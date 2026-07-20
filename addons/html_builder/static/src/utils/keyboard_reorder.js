import { onMounted, onPatched } from "@odoo/owl";
import { localization } from "@web/core/l10n/localization";

/**
 * Maps an arrow keydown on a drag handle to a reorder callback: up/down call
 * `onMove(-1|1)`, left/right call `onNest(-1|1)`. A key without a handler keeps
 * its default behavior.
 *
 * @param {KeyboardEvent} ev
 * @param {Object} handlers
 * @param {(direction: -1|1) => void} handlers.onMove
 * @param {(direction: -1|1) => void} [handlers.onNest] only for trees
 */
function dispatchReorderKey(ev, { onMove, onNest } = {}) {
    // Nesting follows the writing direction, like nested_sortable does while
    // dragging: in RTL the children are indented the other way round.
    const isRTL = localization.direction === "rtl";
    let handler, direction;
    switch (ev.key) {
        case "ArrowUp":
            handler = onMove;
            direction = -1;
            break;
        case "ArrowDown":
            handler = onMove;
            direction = 1;
            break;
        case "ArrowLeft":
            handler = onNest;
            direction = isRTL ? 1 : -1;
            break;
        case "ArrowRight":
            handler = onNest;
            direction = isRTL ? -1 : 1;
            break;
    }
    if (!handler) {
        return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    handler(direction);
}

/**
 * Computes a single step (±1) of the item at `index` in `list`. Every reorder
 * primitive inserts an item after another one, like the drag libraries whose
 * `onDrop` gives a `previous` that is null when dropped first, so only that
 * neighbor is returned.
 *
 * @param {Array} list ordered items (nodes, ids, platforms...)
 * @param {number} index index of the moved item, `< 0` if not found
 * @param {-1|1} direction -1 = up, 1 = down
 * @returns {{ newIndex: number, prev: any }|null} `prev` is the item the moved
 *      one ends up after (null = it becomes first), or null if out of bounds
 */
function computeReorderMove(list, index, direction) {
    if (index < 0) {
        return null;
    }
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= list.length) {
        return null;
    }
    const prev = (direction === -1 ? list[newIndex - 1] : list[newIndex]) ?? null;
    return { newIndex, prev };
}

/**
 * Re-focuses a drag handle after a reorder that rebuilt the DOM: call
 * `setPendingFocus(token)` when triggering the reorder, and `getHandle(token)`
 * is focused on the next mount/patch where it exists, so an intermediate render
 * cannot drop the request.
 *
 * @param {Object} options
 * @param {(token: any) => (HTMLElement|null|undefined)} options.getHandle the
 *      handle to focus, falsy to wait for a later render
 * @returns {{ setPendingFocus: (token: any) => void }}
 */
function useReorderFocusRestore({ getHandle }) {
    let pendingToken = null;

    const restore = () => {
        if (pendingToken === null || pendingToken === undefined) {
            return;
        }
        const handleEl = getHandle(pendingToken);
        if (handleEl) {
            pendingToken = null;
            handleEl.focus();
        }
    };

    onMounted(restore);
    onPatched(restore);

    return {
        setPendingFocus(token) {
            pendingToken = token;
        },
    };
}

/**
 * Wires the arrow keys of a drag handle to the reorder primitive of a module:
 * read the ordered tokens, step the focused one by ±1, move it, then re-focus
 * its handle.
 *
 * @param {Object} options
 * @param {(token: any) => any[]} options.getList ordered tokens (ids,
 *      platforms...) among which `token` moves; receives the moved token, for
 *      the trees whose sibling list depends on it
 * @param {(token: any, prev: any) => void} options.insertAfter moves `token`
 *      after `prev` (null = it becomes first), e.g. `reorderItem(id, previousId)`
 * @param {(token: any) => (HTMLElement|null|undefined)} options.getHandle see
 *      useReorderFocusRestore
 * @param {(token: any, move: Object) => any} [options.getFocusToken] token to
 *      re-focus, if not the moved one (e.g. a row index)
 * @param {(token: any, direction: -1|1) => void} [options.onNest] left/right
 *      handler, for the trees
 * @returns {{ onHandleKeyDown: (ev: KeyboardEvent, token: any) => void,
 *      setPendingFocus: (token: any) => void }} `setPendingFocus` is only for
 *      the moves this hook does not drive itself (e.g. a nest)
 */
export function useKeyboardReorder({
    getList,
    insertAfter,
    getHandle,
    getFocusToken,
    onNest,
}) {
    const reorderFocus = useReorderFocusRestore({ getHandle });

    function moveByKeyboard(token, direction) {
        const list = getList(token);
        const move = computeReorderMove(list, list.indexOf(token), direction);
        if (!move) {
            return;
        }
        reorderFocus.setPendingFocus(getFocusToken ? getFocusToken(token, move) : token);
        insertAfter(token, move.prev);
    }

    return {
        setPendingFocus: reorderFocus.setPendingFocus,
        onHandleKeyDown(ev, token) {
            dispatchReorderKey(ev, {
                onMove: (direction) => moveByKeyboard(token, direction),
                onNest: onNest && ((direction) => onNest(token, direction)),
            });
        },
    };
}
