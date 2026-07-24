import { PgSnapshot } from "@mail/model/field_version";
import { Record } from "./record";
import { STORE_SYM, modelRegistry, untrackFunctions } from "./misc";

/** @typedef {import("./record_list").RecordList} RecordList */

export class Store extends Record {
    static singleton = true;
    /**
     * @param {string} localId
     * @returns {Record}
     */
    get(localId) {
        return this.recordByLocalId.get(localId);
    }

    handleError(err) {
        this._.ERRORS.push(err);
    }

    /** @param {() => any} fn */
    MAKE_UPDATE(fn) {
        this._.UPDATE++;
        if (this._.UPDATE === 1) {
            this._.updateInProgress.set(true);
        }
        let res;
        try {
            res = fn();
        } catch (err) {
            this.handleError(err);
        }
        this._.UPDATE--;
        const deletingRecordsByLocalId = new Map();
        if (this._.UPDATE === 0) {
            // pretend an increased update cycle so that nothing in queue creates many small update cycles
            this._.UPDATE++;
            // Primary writes are applied: release on-hold computed fields so they
            // apply now, before the queues are processed (hooks read fresh values).
            this._.updateInProgress.set(false);
            while (
                this._.FA_QUEUE.size > 0 ||
                this._.FD_QUEUE.size > 0 ||
                this._.RD_QUEUE.size > 0 ||
                this._.RHD_QUEUE.size > 0
            ) {
                const FA_QUEUE = new Map(this._.FA_QUEUE);
                const FD_QUEUE = new Map(this._.FD_QUEUE);
                const RD_QUEUE = new Map(this._.RD_QUEUE);
                const RHD_QUEUE = new Map(this._.RHD_QUEUE);
                this._.FA_QUEUE.clear();
                this._.FD_QUEUE.clear();
                this._.RD_QUEUE.clear();
                this._.RHD_QUEUE.clear();
                while (FA_QUEUE.size > 0) {
                    /** @type {[Record, Map<string, Map<Record, true>>]} */
                    const [record, recMap] = FA_QUEUE.entries().next().value;
                    FA_QUEUE.delete(record);
                    while (recMap.size > 0) {
                        /** @type {[string, Map<Record, true>]} */
                        const [fieldName, fieldMap] = recMap.entries().next().value;
                        recMap.delete(fieldName);
                        const onAdd = record.Model._.fieldsOnAdd.get(fieldName);
                        for (const addedRec of fieldMap.keys()) {
                            try {
                                onAdd?.call(record, addedRec);
                            } catch (err) {
                                this.handleError(err);
                            }
                        }
                    }
                }
                while (FD_QUEUE.size > 0) {
                    /** @type {[Record, Map<string, Map<Record, true>>]} */
                    const [record, recMap] = FD_QUEUE.entries().next().value;
                    FD_QUEUE.delete(record);
                    while (recMap.size > 0) {
                        /** @type {[string, Map<Record, true>]} */
                        const [fieldName, fieldMap] = recMap.entries().next().value;
                        recMap.delete(fieldName);
                        const onDelete = record.Model._.fieldsOnDelete.get(fieldName);
                        for (const removedRec of fieldMap.keys()) {
                            try {
                                onDelete?.call(
                                    record,
                                    removedRec.exists() ? removedRec : undefined
                                );
                            } catch (err) {
                                this.handleError(err);
                            }
                        }
                    }
                }
                this._.deletingRecords.set(true);
                while (RD_QUEUE.size > 0) {
                    /** @type {Record} */
                    const record = RD_QUEUE.keys().next().value;
                    RD_QUEUE.delete(record);
                    // Set before removing the relations below: while true, the record's
                    // getters return their last value instead of running again on a record
                    // being deleted (running would read gone relations and crash). Computed
                    // and sorted relations are not concerned: they must keep updating as
                    // records are removed.
                    record._.deletingSignal.set(true);
                    for (const [localId, names] of record._.uses.data.entries()) {
                        for (const [name2, count] of names.entries()) {
                            const usingRecord =
                                this.recordByLocalId.get(localId) ||
                                deletingRecordsByLocalId.get(localId);
                            if (!usingRecord) {
                                // record already deleted, clean inverses
                                record._.uses.data.delete(localId);
                                continue;
                            }
                            // straight from the containing RecordList: reading the
                            // field would yield the record itself on a One relation
                            const usingList = usingRecord._.fieldsList.get(name2);
                            for (let c = 0; c < count; c++) {
                                usingList.delete(record);
                            }
                        }
                    }
                    for (const lsFieldName of record.Model._.fieldsLocalStorage) {
                        const { localStorageKeyToRecordFields } = record.store._;
                        const key = record._.fieldsLocalStorage.get(lsFieldName).key;
                        const lsKeyMap = localStorageKeyToRecordFields.get(key);
                        lsKeyMap.delete(record);
                        if (lsKeyMap.size === 0) {
                            localStorageKeyToRecordFields.delete(key);
                        }
                    }
                    deletingRecordsByLocalId.set(record.localId, record);
                    this.recordByLocalId.delete(record.localId);
                    this._.ADD_QUEUE("hard_delete", record);
                }
                while (RHD_QUEUE.size > 0) {
                    // effectively delete the record
                    /** @type {Record} */
                    const record = RHD_QUEUE.keys().next().value;
                    record._runDisposeFns();
                    RHD_QUEUE.delete(record);
                    deletingRecordsByLocalId.delete(record.localId);
                }
                this._.deletingRecords.set(false);
            }
            this._.UPDATE--;
            if (this._.ERRORS.length) {
                if (this._.warnErrors) {
                    console.warn("Store data insert aborted due to following errors:");
                    for (const err of this._.ERRORS) {
                        console.warn(err);
                    }
                }
                const [error1] = this._.ERRORS;
                this._.ERRORS = [];
                throw error1;
            }
        }
        return res;
    }
    /**
     * @template T
     * @param {T & {__store_version__?: import("@mail/model/field_version").StoreVersion}} [dataByModelName={}]
     * @param {Object} [options={}]
     * @returns {{ [K in keyof T]: import("models").Models[K][] }}
     */
    insert(dataByModelName = {}, options = {}) {
        const store = this;
        // Only cleanup if we initiated the insert.
        const shouldCleanup = !this._.currentInsertVersion;
        if ("__store_version__" in dataByModelName) {
            const versionMeta = dataByModelName.__store_version__;
            delete dataByModelName.__store_version__;
            this._.currentInsertVersion = {
                ...versionMeta,
                snapshot: new PgSnapshot(versionMeta.snapshot),
            };
        }
        try {
            this.MAKE_UPDATE(function storeInsert() {
                const recordsDataToDelete = [];
                for (const [modelName, data] of Object.entries(dataByModelName)) {
                    if (!store[modelName]) {
                        console.warn(
                            `store.insert() received data for unknown model “${modelName}”.`
                        );
                        continue;
                    }
                    const insertData = [];
                    for (const vals of Array.isArray(data) ? data : [data]) {
                        if (vals._DELETE) {
                            delete vals._DELETE;
                            recordsDataToDelete.push([modelName, vals]);
                        } else {
                            insertData.push(vals);
                        }
                    }
                    store[modelName].insert(insertData, options);
                }
                // Delete after all inserts to make sure a relation potentially registered before the
                // delete doesn't re-add the deleted record by mistake.
                for (const [modelName, vals] of recordsDataToDelete) {
                    store[modelName].get(vals)?.delete();
                }
            });
        } finally {
            if (shouldCleanup) {
                this._.currentInsertVersion = null;
            }
        }
    }
    _cleanupData(data) {
        super._cleanupData(data);
        if (this.Model.getName() === "Store") {
            delete data.Models;
            for (const [name] of modelRegistry.getEntries()) {
                delete data[name];
            }
        }
    }
}
// on the prototype, not as a class field: the Record constructor checks it
// before the class fields initialize, and a class field would go through
// proxySet (@see Record constructor)
Store.prototype[STORE_SYM] = true;
untrackFunctions(Store.prototype, ["handleError", "insert", "onChange", "_cleanupData"]);
