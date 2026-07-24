/** @typedef {import("./record").Record} Record */
/** @typedef {import("./record_list").RecordList} RecordList */

import { ManyFieldVersion, SingleFieldVersion, SKIP_REVISION } from "@mail/model/field_version";
import { isCommandList, isMany, normalizeManyCommands, untrackFunctions } from "@mail/model/misc";
import { RecordInternal } from "@mail/model/record_internal";
import { parseRawValue } from "@mail/utils/common/local_storage";

import { htmlEscape, markup, signal } from "@odoo/owl";

import { browser } from "@web/core/browser/browser";
import { deserializeDate, deserializeDateTime } from "@web/core/l10n/dates";

const Markup = markup().constructor;

/** @typedef {string} LocalStorageKey */
/** @typedef {string} FieldName */

export class StoreInternal extends RecordInternal {
    /** @type {Map<import("./record").Record, Map<string, Map<import("./record").Record, true>>>} */
    FA_QUEUE = new Map(); // field-onadds
    /** @type {Map<import("./record").Record, Map<string, Map<import("./record").Record, true>>>} */
    FD_QUEUE = new Map(); // field-ondeletes
    /** @type {Map<Record, true>} */
    RD_QUEUE = new Map(); // record-deletes
    /** @type {Map<Record, true>} */
    RHD_QUEUE = new Map(); // record-hard-deletes
    ERRORS = [];
    UPDATE = 0;
    /**
     * Current version context used in the current store insert operation.
     *
     * The version data is provided by the server. If no version is provided,
     * each field falls back to its last known version.
     *
     * @type {{
     *    written_fields_by_record: import("@mail/model/field_version").WrittenFieldsByRecord,
     *    snapshot: import("@mail/model/field_version").PgSnapshot
     * }}
     */
    currentInsertVersion = null;
    /**
     * Map of local storage keys of fields synced with local storage to the record and field name.
     *
     * @type {Map<LocalStorageKey, Map<Record, FieldName>>}
     */
    localStorageKeyToRecordFields = new Map();
    warnErrors = true;

    constructor() {
        super(...arguments);
        // arrow: the listener must run on this internal, not the event target
        browser.addEventListener("storage", (ev) => this.onStorage(ev));
    }
    /**
     * Indicates whether the current update cycle was triggered by a
     * `storage` event. Used to prevent writing back to the local
     * storage and creating a feedback loop.
     */
    isUpdatingFromStorageEvent = false;
    /**
     * Reactive flag: an update cycle is applying primary writes. Computed
     * fields hold while it is set and apply when it clears, right
     * before the queue is processed, so their dependencies are settled.
     */
    updateInProgress = signal(false);
    /**
     * Reactive flag: the update cycle is removing deleted records from their
     * relations. Memoized getters hold while it is set (@see
     * RecordInternal.proxyGet): re-running mid-removal would observe
     * half-removed records, e.g. an _inherits parent already unlinked with
     * its routed methods resolving undefined.
     */
    deletingRecords = signal(false);
    onStorage(ev) {
        const entryMap = this.localStorageKeyToRecordFields.get(ev.key);
        if (!entryMap) {
            return;
        }
        this.isUpdatingFromStorageEvent = true;
        try {
            for (const [record, fieldName] of entryMap.entries()) {
                if (ev.newValue === null) {
                    record[fieldName] = record._.fieldsDefault.get(fieldName);
                } else {
                    const parsed = parseRawValue(ev.newValue);
                    if (!parsed) {
                        record[fieldName] = record._.fieldsDefault.get(fieldName);
                    } else {
                        record[fieldName] = parsed.value;
                    }
                }
            }
        } finally {
            this.isUpdatingFromStorageEvent = false;
        }
    }

    /**
     * @param {"compute"|"sort"|"onAdd"|"onDelete"|"hard_delete"} type
     * @param {...any} params
     */
    ADD_QUEUE(type, ...params) {
        switch (type) {
            case "delete": {
                /** @type {import("./record").Record} */
                const [record] = params;
                if (!this.RD_QUEUE.has(record)) {
                    this.RD_QUEUE.set(record, true);
                }
                break;
            }
            case "onAdd": {
                /** @type {[import("./record").Record, string, import("./record").Record]} */
                const [record, fieldName, addedRec] = params;
                const Model = record.Model;
                if (!Model._.fieldsOnAdd.get(fieldName)) {
                    return;
                }
                let recMap = this.FA_QUEUE.get(record);
                if (!recMap) {
                    recMap = new Map();
                    this.FA_QUEUE.set(record, recMap);
                }
                let fieldMap = recMap.get(fieldName);
                if (!fieldMap) {
                    fieldMap = new Map();
                    recMap.set(fieldName, fieldMap);
                }
                fieldMap.set(addedRec, true);
                break;
            }
            case "onDelete": {
                /** @type {[import("./record").Record, string, import("./record").Record]} */
                const [record, fieldName, removedRec] = params;
                const Model = record.Model;
                if (!Model._.fieldsOnDelete.get(fieldName)) {
                    return;
                }
                let recMap = this.FD_QUEUE.get(record);
                if (!recMap) {
                    recMap = new Map();
                    this.FD_QUEUE.set(record, recMap);
                }
                let fieldMap = recMap.get(fieldName);
                if (!fieldMap) {
                    fieldMap = new Map();
                    recMap.set(fieldName, fieldMap);
                }
                fieldMap.set(removedRec, true);
                break;
            }
            case "hard_delete": {
                /** @type {import("./record").Record} */
                const [record] = params;
                // remove from records BEFORE flipping existence: the flip
                // immediately re-applies computed fields, which must never
                // see a non-existing record in Model.records
                delete record.Model.records[record.localId];
                record._.existsSignal.set(false);
                if (!this.RHD_QUEUE.has(record)) {
                    this.RHD_QUEUE.set(record, true);
                }
                break;
            }
        }
    }
    /**
     * @param {Record} record
     * @param {string} fieldName
     * @param {any} value
     */
    updateAttr(record, fieldName, value) {
        const internal = record._;
        const Model = record.Model;
        const fieldType = Model._.fieldsType.get(fieldName);
        const fieldHtml = Model._.fieldsHtml.get(fieldName);
        // The signal is the field's sole storage (created lazily for dynamic attrs):
        // read the current value from it and write the new value to it.
        const sig =
            internal.fieldsSignal.get(fieldName) ?? internal.ensureFieldSignal(record, fieldName);
        const current = sig();
        // signal.set skips an Object.is-equal write on its own; the datetime/date/html
        // branches below compare by value (a fresh-but-equal DateTime/Markup is a new
        // reference), so they guard the write explicitly to avoid an unnecessary notify.
        let shouldChange = current !== value;
        if (fieldType === "datetime" && value) {
            if (!(value instanceof luxon.DateTime)) {
                value = deserializeDateTime(value);
            }
            shouldChange = !current || !value.equals(current);
        }
        if (fieldType === "date" && value) {
            if (!(value instanceof luxon.DateTime)) {
                value = deserializeDate(value);
            }
            shouldChange = !current || !value.equals(current);
        }
        let newValue = value;
        if (fieldHtml) {
            newValue =
                Array.isArray(value) && value[0] === "markup"
                    ? value[1]
                        ? markup(value[1])
                        : ""
                    : value
                    ? htmlEscape(value)
                    : "";
            shouldChange =
                current?.toString() !== newValue?.toString() ||
                current instanceof Markup != newValue instanceof Markup;
        }
        if (shouldChange) {
            sig.set(newValue);
        }
    }
    /**
     * @param {Record} record
     * @param {Object} vals
     */
    updateFields(record, vals) {
        const internal = record._;
        const Model = record.Model;
        let fieldNames = Object.keys(vals);
        const symbols = Object.getOwnPropertySymbols(vals);
        if (symbols.length) {
            fieldNames = fieldNames.concat(symbols);
        }
        for (const fieldName of fieldNames) {
            const value = vals[fieldName];
            if (typeof fieldName === "string" && Model._.resolveParentField(fieldName)) {
                // Inherited field: its value lives on the parent record. Write it
                // through the record, whose set trap forwards inherited fields to
                // the parent (the get trap reads them back from there).
                record[fieldName] = value;
                continue;
            }
            let version = internal.fieldsVersion.get(fieldName);
            if (!version) {
                version = isMany(Model, fieldName)
                    ? new ManyFieldVersion(Model)
                    : new SingleFieldVersion();
                internal.fieldsVersion.set(fieldName, version);
            }
            // Always use the server version if provided, the last known version for the
            // field otherwise.
            const revision = this.currentInsertVersion
                ? {
                      snapshot: this.currentInsertVersion.snapshot,
                      isWrite:
                          this.currentInsertVersion.written_fields_by_record?.[Model.getName()]?.[
                              record.id
                          ]?.includes(fieldName),
                  }
                : version.lastRevision;
            const toApply = version.resolveApply(
                isMany(Model, fieldName) ? normalizeManyCommands(value) : value,
                revision
            );
            if (toApply === SKIP_REVISION) {
                continue;
            }
            if (Model._.fieldsLocalStorage.has(fieldName)) {
                // should immediately write in local storage, for immediately correct next compute;
                // not while constructing (@see RecordInternal.constructing)
                if (!this.isUpdatingFromStorageEvent && !internal.constructing()) {
                    const lse = internal.fieldsLocalStorage.get(fieldName);
                    if (value === internal.fieldsDefault.get(fieldName)) {
                        lse.remove();
                    } else {
                        lse.set(value);
                    }
                }
            }
            if (!Model._.fields.get(fieldName) || Model._.fieldsAttr.get(fieldName)) {
                this.updateAttr(record, fieldName, toApply);
            } else {
                this.updateRelation(record, fieldName, toApply);
            }
        }
    }
    /**
     * @param {Record} record
     * @param {string} fieldName
     * @param {any} value
     */
    updateRelation(record, fieldName, value) {
        /** @type {RecordList<Record>} */
        const recordList = record._.fieldsList.get(fieldName);
        if (isMany(record.Model, fieldName)) {
            this.updateRelationMany(recordList, value);
        } else {
            this.updateRelationOne(recordList, value);
        }
    }
    /**
     * @param {RecordList} recordList
     * @param {any} value
     */
    updateRelationMany(recordList, value) {
        for (const [cmd, cmdData] of value) {
            if (cmd === "REPLACE") {
                recordList._.assign(recordList, cmdData);
                continue;
            }
            for (const item of cmdData) {
                switch (cmd) {
                    case "ADD":
                        recordList.add(item);
                        break;
                    case "ADD.noinv":
                        recordList._.addNoinv(recordList, item);
                        break;
                    case "DELETE":
                        recordList.delete(item);
                        break;
                    case "DELETE.noinv":
                        recordList._.deleteNoinv(recordList, item);
                        break;
                }
            }
        }
    }
    /**
     * @param {RecordList} recordList
     * @param {any} value
     * @returns {boolean} whether the value has changed
     */
    updateRelationOne(recordList, value) {
        if (isCommandList(value)) {
            const [cmd, cmdData] = value.at(-1);
            if (["ADD", "REPLACE"].includes(cmd)) {
                recordList.add(cmdData);
            } else if (cmd === "ADD.noinv") {
                recordList._.addNoinv(recordList, cmdData);
            } else if (cmd === "DELETE.noinv") {
                recordList._.deleteNoinv(recordList, cmdData);
            } else {
                recordList.delete(cmdData);
            }
        } else if ([null, false, undefined].includes(value)) {
            recordList.clear();
        } else {
            recordList.add(value);
        }
    }
}

untrackFunctions(StoreInternal.prototype, [
    "onStorage",
    "ADD_QUEUE",
    "updateAttr",
    "updateFields",
    "updateRelation",
    "updateRelationMany",
    "updateRelationOne",
]);
