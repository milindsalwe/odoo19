import { isRecord, untrackFunctions } from "./misc";

import { computed, immediateEffect, markRaw, proxy, signal, untrack } from "@odoo/owl";

/** @typedef {import("./record").Record} Record */
/** @typedef {import("./record_list").RecordList} RecordList */

const SKIP_COMPUTE = Symbol("skipCompute");

/** @param {RecordList} reclist */
export function getInverse(reclist) {
    return reclist._.owner.Model._.fieldsInverse.get(reclist._.name);
}

/** @param {RecordList} reclist */
export function getTargetModel(reclist) {
    return reclist._.owner.Model._.fieldsTargetModel.get(reclist._.name);
}

/** @param {RecordList} reclist */
export function isOne(reclist) {
    return reclist._.owner.Model._.fieldsOne.get(reclist._.name);
}

export class RecordListInternal {
    /** @type {string} */
    name;
    /** @type {Record} */
    owner;
    /** @type {import("models").Store} set at setup; internal code reads it trap-free here */
    store;
    /**
     * Bound methods returned by proxyGet, memoized so a method read does not
     * allocate a new bound function each time. Keyed by name; rebound when the
     * resolved function changes.
     *
     * @type {Map<string|symbol, { fn: Function, bound: Function }>}
     */
    boundFns = new Map();
    /**
     * The localId list, this relation's sole storage. Exposed through the `data`
     * accessor below (the RecordList one forwards here); read raw via `dataSignal()`
     * only for non-reactive bookkeeping.
     *
     * @type {import("@odoo/owl").Signal<string[]>}
     */
    dataSignal = signal([]);
    /**
     * The localId list, as two deliberate reactive channels so each list operation
     * notifies observers exactly once:
     *  - reads and in-place mutations go through `proxy(dataSignal())`, owl's fine-grained
     *    per-key reactivity, so a `push`/`splice` notifies only the positions that changed;
     *  - whole-list replacement (`this.data = [...]`) goes through `dataSignal.set()`, the
     *    signal's single atom, so a reorder notifies once, not once per moved index.
     * Neither channel alone works: `signal.Array` is a single atom (an in-place push fires
     * it twice and over-notifies), while a coarse `signal` with `.set` for everything loses
     * the reorder's notify to immediateEffect re-entrancy (under-notifies). Both break the
     * "record list sort should be manually observable" test.
     *
     * @type {string[]}
     */
    get data() {
        return proxy(this.dataSignal());
    }
    set data(localIds) {
        this.dataSignal.set(localIds);
    }
    /**
     * Applies this relation's lazy compute on read: installed on demand by
     * RecordInternal.compute the first time the field is read, absent (hence
     * the optional call at the read sites) on a relation with no compute. @see
     * RecordInternal.compute for the eager-vs-lazy and on-hold behaviour.
     *
     * @type {() => void}
     */
    triggerCompute;
    /**
     * Applies this relation's lazy sort on read, same shape as
     * {@link triggerCompute}: installed by {@link sort}, absent on an unsorted
     * relation.
     *
     * @type {() => void}
     */
    triggerSort;
    /** @type {boolean} the field declares a compute (cached at setup for the read path) */
    computable;
    /** @type {boolean} the field declares a sort (cached at setup for the read path) */
    sortable;
    /** @type {boolean} the compute is currently running (re-entrancy guard) */
    computing;
    /** @type {boolean} the compute has been applied at least once */
    computeApplied;
    /** @type {boolean} the compute is installed (set before its first run) */
    computeInstalled;
    /** @type {boolean} the sort is currently running (re-entrancy guard) */
    sorting;
    /** @type {boolean} the sort is installed */
    sortInstalled;

    constructor() {
        markRaw(this);
    }

    /**
     * Technical construction of a record list: everything past the Array
     * bootstrap of the RecordList constructor, which delegates here. Sets up
     * the internal state and returns the record list: the proxy that
     * intercepts all content access.
     *
     * @param {RecordList} rawRecordList
     * @param {Record} [owner] the record whose relation field this list contains
     * @param {string} [name] the relation field name
     * @returns {RecordList}
     */
    setupRecordList(rawRecordList, owner, name) {
        const self = this;
        markRaw(rawRecordList); // record list is reactive through data/dataSignal
        const recordList = new Proxy(rawRecordList, {
            get(...args) {
                return self.proxyGet(...args);
            },
            set(...args) {
                return self.proxySet(...args);
            },
        });
        markRaw(recordList); // record list is reactive through data/dataSignal
        if (owner) {
            this.name = name;
            this.owner = owner;
            this.store = owner.store;
            const Model = owner.Model;
            this.computable = Boolean(Model._.fieldsCompute.get(name));
            this.sortable = Boolean(Model._.fieldsSort.get(name));
            if (this.computable && Model._.fieldsEager.get(name)) {
                // an eager compute must apply even when the field is never
                // read (inverses rely on it): install it at creation; a read
                // installs the lazy ones (@see proxyGet)
                this.compute(recordList);
            }
        }
        return recordList;
    }
    /**
     * Version of add() that does not update the inverse.
     * This is internally called when inserting (with intent to add)
     * on relational field with inverse, to prevent infinite loops.
     *
     * @param {RecordList} recordList
     * @param {...Record}
     */
    addNoinv(recordList, ...records) {
        const self = this;
        const store = this.store;
        if (isOne(recordList)) {
            const last = records.at(-1);
            if (isRecord(last) && last.in(recordList)) {
                return;
            }
            const record = self.insert(
                recordList,
                last,
                function recordList_AddNoInvOneInsert(record) {
                    if (record.localId !== self.data[0]) {
                        const old = recordList.at(-1);
                        self.data.pop();
                        old?._.uses.delete(recordList);
                        self.data.push(record.localId);
                        record._.uses.add(recordList);
                    }
                },
                { inv: false }
            );
            store._.ADD_QUEUE("onAdd", self.owner, self.name, record);
            return;
        }
        for (const val of records) {
            if (isRecord(val) && val.in(recordList)) {
                continue;
            }
            const record = self.insert(
                recordList,
                val,
                function recordList_AddNoInvManyInsert(record) {
                    if (self.data.indexOf(record.localId) === -1) {
                        self.data.push(record.localId);
                        record._.uses.add(recordList);
                    }
                },
                { inv: false }
            );
            store._.ADD_QUEUE("onAdd", self.owner, self.name, record);
        }
    }
    /** @param {R[]|any[]} data */
    assign(recordList, data) {
        const self = this;
        const store = this.store;
        return store.MAKE_UPDATE(function recordListAssign() {
            /** @type {Record[]|Set<Record>|RecordList<Record|any[]>} */
            const collection = isRecord(data) ? [data] : data;
            // data and collection could be same record list,
            // save before clear to not push mutated recordlist that is empty
            const vals = [...collection];
            // membership by localId set, not by scanning record arrays: a
            // REPLACE of a big list (e.g. a thread's messages on every fetch)
            // would otherwise pay a records scan per record. Copied: the raw
            // list mutates during the inserts (inverse commands write back).
            const oldLocalIds = new Set(self.dataSignal());
            const newRecords = vals.map((val) =>
                self.insert(recordList, val, function recordListAssignInsert(record) {
                    if (!oldLocalIds.has(record._.localId)) {
                        record._.uses.add(recordList);
                        store._.ADD_QUEUE("onAdd", self.owner, self.name, record);
                    }
                })
            );
            const newLocalIds = newRecords.map((newRecord) => newRecord._.localId);
            const newLocalIdSet = new Set(newLocalIds);
            const inverse = getInverse(recordList);
            for (const localId of oldLocalIds) {
                if (!newLocalIdSet.has(localId)) {
                    const oldRecord = store.recordByLocalId.get(localId);
                    oldRecord._.uses.delete(recordList);
                    store._.ADD_QUEUE("onDelete", self.owner, self.name, oldRecord);
                    if (inverse) {
                        store._.updateFields(oldRecord, {
                            [inverse]: [["DELETE", self.owner]],
                        });
                    }
                }
            }
            self.data = newLocalIds;
        });
    }
    /**
     * Version of delete() that does not update the inverse.
     * This is internally called when inserting (with intent to delete)
     * on relational field with inverse, to prevent infinite loops.
     *
     * @param {RecordList} recordList
     * @param {...Record}
     */
    deleteNoinv(recordList, ...records) {
        const self = this;
        const store = this.store;
        for (const val of records) {
            const record = self.insert(
                recordList,
                val,
                function recordList_DeleteNoInv_Insert(record) {
                    const index = self.data.indexOf(record.localId);
                    if (index !== -1) {
                        recordList.splice(index, 1);
                    }
                },
                { inv: false }
            );
            store._.ADD_QUEUE("onDelete", self.owner, self.name, record);
        }
    }
    /**
     * @param {RecordList} recordList
     * @param {R|any} val
     * @param {(R) => void} [fn] function that is called in-between preinsert and
     *   insert. Preinsert only inserted what's needed to make record, while
     *   insert finalize with all remaining data.
     * @param {boolean} [inv=true] whether the inverse should be added or not.
     *   It is always added except when during an insert on a relational field,
     *   in order to avoid infinite loop.
     * @param {"ADD"|"DELETE} [mode="ADD"] the mode of insert on the relation.
     *   Important to match the inverse. Most of the time it's "ADD", that is when
     *   inserting the relation the inverse should be added. Exception when the insert
     *   comes from deletion, we want to "DELETE".
     */
    insert(recordList, val, fn, { inv = true, mode = "ADD" } = {}) {
        const inverse = getInverse(recordList);
        const targetModel = getTargetModel(recordList);
        if (typeof val !== "object") {
            if (Array.isArray(this.store[targetModel].id)) {
                throw new Error(
                    `Cannot insert "${val}" on relational field "${this.owner.Model.getName()}/${
                        this.name
                    }": target model "${targetModel}" doesn't support single-id data!`
                );
            }
            // single-id data
            val = { [this.store[targetModel].id]: val };
        }
        if (inverse && inv) {
            // special command to call addNoinv/deleteNoInv, to prevent infinite loop
            const target = val;
            target[inverse] = [[mode === "ADD" ? "ADD.noinv" : "DELETE.noinv", this.owner]];
        }
        /** @type {R} */
        let newRecord;
        if (!isRecord(val)) {
            newRecord = this.store[targetModel].preinsert(val);
        } else {
            newRecord = val;
        }
        fn?.(newRecord);
        if (!isRecord(val)) {
            // was preinserted, fully insert now
            this.store[targetModel].insert(val);
        }
        return newRecord;
    }
    proxyGet(rawRecordList, name, recordList) {
        // internal plumbing first: reading it must not apply the compute/sort below
        if (name === "_") {
            return this;
        }
        if (name === "_store") {
            return this.store;
        }
        // A computed/sorted relation is a concern of the list, not the owner:
        // reading the owner's field just yields this list, its records are
        // consumed here. So the compute/sort is installed lazily on the first
        // read of the list (its content) and kept up to date on ANY read,
        // including through a held alias. Re-entrant reads from the running
        // compute/sort are guarded by the triggers themselves. computable and
        // sortable are false while the list is being constructed (its methods
        // are read to be wrapped before the owner is known, @see constructor).
        if (this.computable) {
            if (!this.computeInstalled) {
                this.compute(recordList);
            }
            this.triggerCompute?.();
        }
        if (this.sortable && name !== "length") {
            // the count does not depend on order, so a `.length` read needs the
            // compute (content) but not the sort
            if (!this.sortInstalled) {
                this.sort(recordList);
            }
            this.triggerSort?.();
        }
        if (name === "length") {
            // before the own-property dispatch below: the raw array's own
            // length is meaningless (the content lives in data)
            return this.data.length;
        }
        if (
            typeof name === "symbol" ||
            Object.prototype.hasOwnProperty.call(rawRecordList, name) ||
            Object.prototype.hasOwnProperty.call(rawRecordList.constructor.prototype, name)
        ) {
            const res = Reflect.get(...arguments);
            if (typeof res === "function") {
                // memoized bind: a method read must not allocate each time
                const memo = this.boundFns.get(name);
                if (memo?.fn === res) {
                    return memo.bound;
                }
                const bound = res.bind(recordList);
                this.boundFns.set(name, { fn: res, bound });
                return bound;
            }
            return res;
        }
        if (!window.isNaN(parseInt(name))) {
            // support for "array[index]" syntax (symbols cannot reach here:
            // they all matched the own/prototype dispatch above)
            const index = parseInt(name);
            return this.store.recordByLocalId.get(this.data[index]);
        }
        if (name === "reverse" || name === "fill" || name === "copyWithin") {
            // the in-place Array mutators RecordList does not redefine: run
            // over the record array below they would mutate a throwaway copy,
            // silently leaving the relation untouched; make the misuse explicit
            throw new Error(
                `"${name}" is not supported on record lists: copy first (e.g. slice())`
            );
        }
        // Any other Array.prototype member (the long tail: lastIndexOf, join,
        // flat, findLast, ...): run it on a real array of the records. It must
        // be a materialized array, not this proxy: methods that probe element
        // existence (lastIndexOf's `k in O`) read the raw array, whose slots
        // are empty (the content lives in the data signal, @see the index
        // branch above).
        const array = [...rawRecordList[Symbol.iterator].call(recordList)];
        return array[name]?.bind(array);
    }
    proxySet(rawRecordList, name, val, recordList) {
        const self = this;
        const store = this.store;
        return store.MAKE_UPDATE(function recordListSet() {
            if (typeof name !== "symbol" && !window.isNaN(parseInt(name))) {
                // support for "array[index] = r3" syntax
                const index = parseInt(name);
                self.insert(recordList, val, function recordListSet_Insert(newRecord) {
                    const oldRecord = store.recordByLocalId.get(self.data[index]);
                    self.data[index] = newRecord?.localId;
                    if (oldRecord && oldRecord.notEq(newRecord)) {
                        oldRecord._.uses.delete(recordList);
                    }
                    store._.ADD_QUEUE("onDelete", self.owner, self.name, oldRecord);
                    const inverse = getInverse(recordList);
                    if (inverse) {
                        store._.updateFields(oldRecord, {
                            [inverse]: [["DELETE", self.owner]],
                        });
                    }
                    if (newRecord) {
                        newRecord._.uses.add(recordList);
                        store._.ADD_QUEUE("onAdd", self.owner, self.name, newRecord);
                        if (inverse) {
                            store._.updateFields(newRecord, {
                                [inverse]: [["ADD", self.owner]],
                            });
                        }
                    }
                });
            } else if (name === "length") {
                const newLength = parseInt(val);
                if (newLength !== self.dataSignal().length) {
                    if (newLength < self.dataSignal().length) {
                        recordList.splice(newLength, self.dataSignal().length - newLength);
                    }
                    self.data.length = newLength;
                }
            } else {
                return Reflect.set(rawRecordList, name, val, recordList);
            }
            return true;
        });
    }
    /**
     * Applies `func` as the order of the record list, in place.
     *
     * @param {RecordList} recordList
     * @param {(a: R, b: R) => number} func
     */
    sortRecordList(recordList, func) {
        // sort on copy of list so that reactive observers not triggered while sorting
        const records = this.data.map((localId) => this.store.recordByLocalId.get(localId));
        records.sort(func);
        const data = records.map((record) => record.localId);
        const hasChanged = this.data.some((localId, i) => localId !== data[i]);
        if (hasChanged) {
            // through the record list: the write must keep the update-cycle
            // and untracked-write semantics of the set trap
            recordList.data = data;
        }
    }
    /**
     * Back the computed relation with an owl computed() (the compute function,
     * bound to the owner record proxy) and an immediate-effect applier that
     * writes the computed value through updateFields whenever it changes, so
     * field-specific behavior (relation normalization, inverses, insert data,
     * type coercion) keeps working.
     *
     * @param {RecordList} recordList
     */
    compute(recordList) {
        const self = this;
        const owner = this.owner;
        const fieldName = this.name;
        const Model = owner.Model;
        const store = this.store;
        const ownerInternal = owner._;
        const storeInternal = store._;
        let runCounter = 0;
        let appliedRun = 0;
        let lastComputed;
        function sameAsLastComputed(value) {
            if (Object.is(value, lastComputed)) {
                return true;
            }
            return (
                Array.isArray(value) &&
                Array.isArray(lastComputed) &&
                value.length === lastComputed.length &&
                value.every((item, i) => Object.is(item, lastComputed[i]))
            );
        }
        const cmp = computed(function computeField() {
            if (!ownerInternal.existsSignal()) {
                return SKIP_COMPUTE;
            }
            if (ownerInternal.constructing()) {
                // hold while the owner is being created: the compute would
                // read fields whose ids are not assigned yet (@see
                // RecordInternal.constructing)
                return SKIP_COMPUTE;
            }
            if (
                !Model._.inheritsFields.has(fieldName) &&
                untrack(() => storeInternal.updateInProgress())
            ) {
                // Hold while an update cycle applies its primary writes.
                // Subscribe to updateInProgress only while on hold (for the
                // release): when running free, an updateInProgress flip from a
                // nested cycle (e.g. a record insert done by applying this very
                // value) must not invalidate the computed.
                void storeInternal.updateInProgress();
                if (!Model._.fieldsEager.get(fieldName)) {
                    // Lazy field: keep the current value while on hold. The
                    // SKIP sentinel reads as a value change on this computed,
                    // and a lazy field's reader tracks this computed (@see
                    // proxyGet), so it would re-run on every hold/release
                    // toggle even when the settled value is unchanged. Eager
                    // fields keep the sentinel (their effect resumes when
                    // updateInProgress clears regardless).
                    return lastComputed;
                }
                return SKIP_COMPUTE;
            }
            runCounter++;
            self.computing = true;
            try {
                const value = Model._.fieldsCompute.get(fieldName).call(owner);
                // Stabilize the return: with the same (shallow) content,
                // return the previous reference so observers of this computed
                // are not re-notified for an equivalent recompute (fresh
                // arrays would otherwise read as a change on every run).
                if (!sameAsLastComputed(value)) {
                    lastComputed = value;
                }
                return lastComputed;
            } catch (err) {
                store.handleError(err);
                return SKIP_COMPUTE;
            } finally {
                self.computing = false;
            }
        });
        function applyCompute() {
            if (self.computing) {
                // re-entrant read while this field's own compute is running
                // (compute cycle): callers use the current value, and the
                // in-flight run applies the final one
                return;
            }
            // Loop until the computed settles: writing the value through
            // updateFields can re-invalidate the computed (e.g. relation
            // bookkeeping); a stale computed left behind would silently
            // swallow all future invalidations (its observers are only
            // scheduled on the fresh -> stale transition).
            for (let i = 0; i < 100; i++) {
                const computedValue = cmp();
                if (computedValue === SKIP_COMPUTE) {
                    return;
                }
                if (runCounter === appliedRun) {
                    // the computed did not re-run: settled
                    return;
                }
                appliedRun = runCounter;
                self.computeApplied = true;
                untrack(() => storeInternal.updateFields(owner, { [fieldName]: computedValue }));
            }
            console.warn(`compute of "${fieldName}" did not settle (compute cycle?)`);
        }
        // Any read of the list, field access or held alias alike, must see an
        // up-to-date value: the trigger lives on the RecordList itself (@see
        // proxyGet). It is on hold while an update cycle applies its writes
        // (internal bookkeeping reads the list through its proxy and must see
        // the stored state, not re-apply it). Eager fields only trigger until
        // their permanent effect lands; lazy fields trigger on every read.
        self.triggerCompute = function triggerCompute() {
            if (untrack(() => storeInternal.updateInProgress())) {
                return;
            }
            if (!Model._.fieldsEager.get(fieldName) || !self.computeApplied) {
                applyCompute();
            }
        };
        // mark installed BEFORE the effect's first run: the compute body reads
        // fields through proxyGet, which lazily installs computes on read and
        // must see this one as already installed (re-entrancy)
        self.computeInstalled = true;
        // Known limitation: a computed relation recomputes only when this side
        // is read (not the inverse side), and the inverse of a compute is a
        // plain writable relation, not a read-only computed.
        if (Model._.fieldsEager.get(fieldName)) {
            // Eager fields (declared eager, or forced eager because they take
            // part in an inverse pair, @see makeStore) keep a permanent
            // applier that follows dependencies regardless of observers:
            // their stored RecordList feeds the other side without a re-read.
            // Lazy fields have no effect: proxyGet triggers the compute on read
            // (subscribed while observed through the backing computed), so a
            // dependency change with no reader leaves the stored value stale
            // until the next read.
            const stopFn = immediateEffect(applyCompute);
            owner._registerDisposeFn(stopFn);
        }
    }
    /**
     * Back the sorted relation with an owl computed(): the sort (compare
     * function reads included) runs inside the computed, so it re-runs
     * whenever the list content or any compared field changes; the reorder is
     * applied in place when it differs. Lazy: proxyGet triggers it on read
     * (@see proxyGet), so a compared-field change with no observer does not
     * re-sort (the order stays stale until the next observed read). On hold
     * during update cycles like computed fields.
     *
     * @param {RecordList} recordList
     */
    sort(recordList) {
        const self = this;
        const owner = this.owner;
        const fieldName = this.name;
        const Model = owner.Model;
        const store = this.store;
        const ownerInternal = owner._;
        const storeInternal = store._;
        let runCounter = 0;
        const cmp = computed(function sortField() {
            if (!ownerInternal.existsSignal()) {
                return;
            }
            if (untrack(() => storeInternal.updateInProgress())) {
                // hold while an update cycle applies its primary writes;
                // subscribe to updateInProgress only while on hold (see compute())
                void storeInternal.updateInProgress();
                return;
            }
            runCounter++;
            // guard so a re-read of the list from within the sort (below, and
            // through the compare fn) does not trigger the sort again (@see proxyGet)
            self.sorting = true;
            try {
                const func = Model._.fieldsSort.get(fieldName).bind(owner);
                self.sortRecordList(recordList, func);
                // re-read after a possible reorder: applying it replaces the
                // raw list array, and the subscriptions must target the new
                // one or later in-place additions go unnoticed
                void self.data.forEach((i) => i);
            } catch (err) {
                store.handleError(err);
            } finally {
                self.sorting = false;
            }
        });
        let appliedRun = 0;
        // sorts are always lazy: triggered on any read of the list (field
        // access or held alias, @see proxyGet), guarded against a re-read from
        // within the running sort (which would recurse) and suspended while an
        // update cycle applies its writes (internal bookkeeping, e.g. delete
        // splices, must not re-sort mid-mutation)
        this.triggerSort = function triggerSort() {
            if (self.sorting || untrack(() => storeInternal.updateInProgress())) {
                return;
            }
            // Loop until the computed settles: the reorder it applies
            // re-invalidates it (it read the list before writing it), and a
            // stale computed left behind would silently swallow all future
            // invalidations (see compute()).
            for (let i = 0; i < 100; i++) {
                void cmp();
                if (runCounter === appliedRun) {
                    return;
                }
                appliedRun = runCounter;
            }
            console.warn(`sort of "${fieldName}" did not settle`);
        };
        // mark installed; lazy: no permanent effect, the list triggers on read
        this.sortInstalled = true;
    }
}

untrackFunctions(RecordListInternal.prototype, ["assign", "compute", "proxySet", "sort"]);
