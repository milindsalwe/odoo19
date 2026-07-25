import { ATTR_SYM, MANY_SYM, ONE_SYM, untrackFunctions } from "./misc";
import { Record } from "./record";
import { RecordInternal } from "./record_internal";

import { markRaw, untrack } from "@odoo/owl";

export class ModelInternal {
    /**
     * The class of the per-record internal, instantiated by the Record
     * constructor, which cannot import it (record_internal.js imports
     * record.js and the module loader rejects dependency cycles).
     */
    RecordInternal = RecordInternal;
    /**
     * The Model this internal belongs to, set at creation (@see makeStore).
     *
     * @type {typeof import("./record").Record}
     */
    Model;
    /** @type {Map<string, boolean>} */
    fields = new Map();
    /** @type {Map<string, boolean>} */
    fieldsAttr = new Map();
    /** @type {Map<string, boolean>} */
    fieldsOne = new Map();
    /** @type {Map<string, boolean>} */
    fieldsMany = new Map();
    /** @type {Map<string, boolean>} */
    fieldsHtml = new Map();
    /** @type {Map<string, string>} */
    fieldsTargetModel = new Map();
    /** @type {Map<string, () => Function[]>} */
    fieldsCompute = new Map();
    /** @type {Map<string, boolean>} */
    fieldsEager = new Map();
    /**
     * Names of the plain `get foo()` accessors on the model prototype, auto-
     * memoized as per-record owl `computed()`. Filled lazily on first read
     * (@see RecordInternal.proxyGet classification); only the name is recorded:
     * the computed resolves the getter live on the prototype chain at each
     * recompute, so a late patch() is honored.
     *
     * @type {Set<string>}
     */
    fieldsGetter = new Set();
    /**
     * Names known NOT to be auto-memoizable getters (methods, get/set pairs,
     * plain lookups), cached so the lazy classification in proxyGet walks each
     * unknown name's prototype chain only once (@see RecordInternal.proxyGet).
     *
     * @type {Set<string>}
     */
    fieldsNotGetter = new Set();
    /** @type {Map<string, string>} */
    fieldsInverse = new Map();
    /** @type {Map<string, () => void>} */
    fieldsOnAdd = new Map();
    /** @type {Map<string, () => void>} */
    fieldsOnDelete = new Map();
    /** @type {Map<string, () => number>} */
    fieldsSort = new Map();
    /** @type {Map<string, string>} */
    fieldsType = new Map();
    /**
     * Attr fields opting into deep reactivity: their object/array value is
     * wrapped in an owl reactive proxy on read (@see RecordInternal.proxyGet)
     * so an in-place mutation of its content is observed. Off by default: a
     * plain attr only tracks whole-value replacement.
     *
     * @type {Set<string>}
     */
    fieldsReactiveContent = new Set();
    /** @type {Set<string>} */
    fieldsLocalStorage = new Set();
    /**
     * Set of field names on the current model that are _inherits fields.
     *
     * @type {Set<string>}
     */
    inheritsFields = new Set();
    /**
     * Set of field names on the current model that are the inverse of _inherits fields.
     *
     * @type {Set<string>}
     */
    inheritsInverseFields = new Set();
    /**
     * Cache of resolved inherited-field routings: field name -> the relation
     * field it is read/written through on a parent (@see resolveParentField).
     * Populated on access (only positive results, a parent field once it
     * exists stays), cleared for a field this model later declares as its own.
     *
     * @type {Map<string, string>}
     * */
    parentFields = new Map();

    constructor() {
        markRaw(this);
    }

    registerField(fieldName, data) {
        this.fields.set(fieldName, true);
        if (data[ATTR_SYM]) {
            this.fieldsAttr.set(fieldName, true);
        }
        if (data[ONE_SYM]) {
            this.fieldsOne.set(fieldName, true);
        }
        if (data[MANY_SYM]) {
            this.fieldsMany.set(fieldName, true);
        }
        if (data.localStorage) {
            if (!data[ATTR_SYM]) {
                throw new Error(
                    `Unsupported option "localStorage" on relational field "${fieldName}". Only Attr fields are persisted to local storage.`
                );
            }
            // Restore happens at field creation (@see RecordInternal.ensureFieldSignal)
            // and persistence on write (@see StoreInternal.updateFields).
            this.fieldsLocalStorage.add(fieldName);
        }
        for (const key in data) {
            const value = data[key];
            if (
                !["default", "html", "localStorage", "reactiveContent", "type"].includes(key) &&
                data[ATTR_SYM]
            ) {
                throw new Error(
                    `Unsupported option "${key}" on Attr field "${fieldName}". Attr fields only support "html", "localStorage", "reactiveContent" and "type".`
                );
            }
            switch (key) {
                case "html": {
                    if (!value) {
                        break;
                    }
                    this.fieldsHtml.set(fieldName, value);
                    break;
                }
                case "targetModel": {
                    this.fieldsTargetModel.set(fieldName, value);
                    break;
                }
                case "compute": {
                    this.fieldsCompute.set(fieldName, value);
                    break;
                }
                case "eager": {
                    if (!value) {
                        break;
                    }
                    this.fieldsEager.set(fieldName, value);
                    break;
                }
                case "sort": {
                    this.fieldsSort.set(fieldName, value);
                    break;
                }
                case "inverse": {
                    this.fieldsInverse.set(fieldName, value);
                    break;
                }
                case "onAdd": {
                    this.fieldsOnAdd.set(fieldName, value);
                    break;
                }
                case "onDelete": {
                    this.fieldsOnDelete.set(fieldName, value);
                    break;
                }
                case "type": {
                    this.fieldsType.set(fieldName, value);
                    break;
                }
                case "reactiveContent": {
                    if (value) {
                        this.fieldsReactiveContent.add(fieldName);
                    }
                    break;
                }
            }
        }
        // this model now owns fieldName, so it is not routed to a parent: an
        // earlier read may have cached a parent routing for it (@see
        // resolveParentField), drop that.
        this.parentFields.delete(fieldName);
        // A record of a model _inheriting this one may have read `fieldName`
        // before this registration made the routing resolvable: the read backed
        // the name by a plain dynamic-attr signal (kept reactive for the
        // genuinely-own dynamic attrs), which would shadow the routing through
        // the prepared-field fast path. Drop the phantoms (an undefined-valued
        // signal was never written) so the next read routes to the parent; a
        // written value stays and keeps shadowing, like a plain write to an
        // unregistered name always did.
        const modelName = this.Model.getName();
        for (const ChildModel of Object.values(this.Model.store.Models)) {
            if (!ChildModel._inherits || !(modelName in ChildModel._inherits)) {
                continue;
            }
            for (const localId in ChildModel.records) {
                const internal = ChildModel.records[localId]._;
                const sig = internal.fieldsSignal.get(fieldName);
                if (sig && untrack(sig) === undefined) {
                    internal.fieldsSignal.delete(fieldName);
                }
            }
        }
        // Cross-stamp a relation field's inverse on its target model (the pair
        // is symmetric) and force both sides eager (a lazy compute cannot
        // follow an inverse). The target model exists: it is created with its
        // module (a lazily loaded module registers it before its records or a
        // relation to it are used, and the store materializes it, @see
        // makeStore); a missing one is a field pointing at an unregistered model.
        if (this.fieldsOne.get(fieldName) || this.fieldsMany.get(fieldName)) {
            const targetModel = this.fieldsTargetModel.get(fieldName);
            const OtherModel = this.Model.store.Models[targetModel];
            if (targetModel && !OtherModel) {
                throw new Error(`No target model ${targetModel} exists`);
            }
            const inverse = this.fieldsInverse.get(fieldName);
            if (inverse) {
                const rel2TargetModel = OtherModel._.fieldsTargetModel.get(inverse);
                const rel2Inverse = OtherModel._.fieldsInverse.get(inverse);
                if (rel2TargetModel && rel2TargetModel !== modelName) {
                    throw new Error(
                        `Fields ${OtherModel.getName()}.${inverse} has wrong targetModel. Expected: "${modelName}" Actual: "${rel2TargetModel}"`
                    );
                }
                if (rel2Inverse && rel2Inverse !== fieldName) {
                    throw new Error(
                        `Fields ${OtherModel.getName()}.${inverse} has wrong inverse. Expected: "${fieldName}" Actual: "${rel2Inverse}"`
                    );
                }
                OtherModel._.fieldsTargetModel.set(inverse, modelName);
                OtherModel._.fieldsInverse.set(inverse, fieldName);
                this.fieldsEager.set(fieldName, true);
                OtherModel._.fieldsEager.set(inverse, true);
                // a record of either model may already exist with its side's
                // list created lazily (its records constructed before the
                // inverse forced it eager, now that fields register on first
                // construction, not up front): install the eager compute of a
                // computed relation on those so the inverse is maintained (a
                // plain relation needs no eager applier,
                // @see RecordListInternal.compute).
                const installEagerCompute = (modelInternal, name) => {
                    if (!modelInternal.fieldsCompute.get(name)) {
                        return;
                    }
                    const { records } = modelInternal.Model;
                    for (const localId in records) {
                        const recordList = records[localId]._.fieldsList.get(name);
                        if (recordList && !recordList._.computeInstalled) {
                            recordList._.compute(recordList);
                        }
                    }
                };
                installEagerCompute(this, fieldName);
                installEagerCompute(OtherModel._, inverse);
            }
        }
        // fieldName is a relation this model _inherits through: mark it and add
        // its inverse to the parent's inverse-fields set (needed to delete the
        // dependent records with the parent, @see Record.delete). Its inverse
        // is known from the field definition, unlike at makeStore where the
        // child's fields are not registered yet.
        if (Object.values(this.Model._inherits ?? {}).includes(fieldName)) {
            this.inheritsFields.add(fieldName);
            const inverse = this.fieldsInverse.get(fieldName);
            if (!inverse) {
                throw new Error(
                    `Missing inverse field of "${fieldName}" for _inherits in "${this.Model.getName()}"`
                );
            }
            const parentModelName = Object.keys(this.Model._inherits).find(
                (name) => this.Model._inherits[name] === fieldName
            );
            this.Model.store.Models[parentModelName]._.inheritsInverseFields.add(inverse);
        }
    }

    /**
     * The relation field `name` is read/written through to a parent, or
     * undefined when `name` is not inherited. Resolved on access (no up-front
     * parentFields build): `name` is inherited when this model does not own it
     * (no own field, nothing on its class prototype) and an _inherits parent
     * provides it, i.e. it is one of the parent's registered fields or a
     * getter/function on the parent's class prototype (a framework member on
     * Record.prototype is the record's own, not inherited). A positive result is
     * cached (a parent field, once it exists, stays); a negative is not (the
     * parent may register `name` later). Cleared for a field this model later
     * declares (@see registerField).
     *
     * @param {string} name
     * @returns {string|undefined}
     */
    resolveParentField(name) {
        const cached = this.parentFields.get(name);
        if (cached) {
            return cached;
        }
        const inherits = this.Model._inherits;
        if (!inherits || this.fields.has(name) || name in this.Model.prototype) {
            return undefined;
        }
        for (const parentModelName in inherits) {
            const ParentModel = this.Model.store.Models[parentModelName];
            let provides = ParentModel._.fields.has(name);
            for (
                let proto = ParentModel.prototype;
                !provides && proto && proto !== Record.prototype && proto !== Object.prototype;
                proto = Object.getPrototypeOf(proto)
            ) {
                const descriptor = Object.getOwnPropertyDescriptor(proto, name);
                if (descriptor) {
                    provides = Boolean(descriptor.get || typeof descriptor.value === "function");
                    break;
                }
            }
            if (provides) {
                const viaField = inherits[parentModelName];
                this.parentFields.set(name, viaField);
                return viaField;
            }
        }
        return undefined;
    }
}

untrackFunctions(ModelInternal.prototype, ["registerField"]);
