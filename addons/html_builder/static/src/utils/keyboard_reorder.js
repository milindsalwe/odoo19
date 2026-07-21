import { onMounted, onPatched } from "@odoo/owl";
import { localization } from "@web/core/l10n/localization";

/**
 * Routes arrow keys on a drag handle to reorder/nest callbacks.
 * Up/down call `onMove(±1)`, left/right call `onNest(±1)` (RTL-aware).
 *
 * @param {KeyboardEvent} ev
 * @param {Object} handlers
 * @param {(direction: -1|1) => void} handlers.onMove
 * @param {(direction: -1|1) => void} [handlers.onNest]
 */
function dispatchReorderKey(ev, { onMove, onNest } = {}) {
    // Left/right follow the writing direction (RTL reverses nesting indent).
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
 * Computes one step (±1) for `index` in `list`, returning the neighbor the
 * moved item lands after (`prev`, null = becomes first), or null if out of
 * bounds.
 *
 * @param {Array} list
 * @param {number} index index of the moved item
 * @param {-1|1} direction
 * @returns {{ newIndex: number, prev: any }|null}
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
 * Re-focuses a drag handle after the DOM is rebuilt. Call
 * `setPendingFocus(token)` before the reorder; the focus is applied on the
 * next mount/patch once `getHandle(token)` returns an element.
 *
 * @param {Object} options
 * @param {(token: any) => (HTMLElement|null|undefined)} options.getHandle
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
 * Wires arrow keys on a drag handle to a reorder primitive: moves the focused
 * token by ±1 and re-focuses its handle after the render.
 *
 * @param {Object} options
 * @param {(token: any) => any[]} options.getList ordered tokens; receives the
 *      moved token (useful for trees where the sibling list depends on it)
 * @param {(token: any, prev: any) => void} options.insertAfter moves `token`
 *      after `prev` (null = becomes first)
 * @param {(token: any) => (HTMLElement|null|undefined)} options.getHandle
 * @param {(token: any, move: Object) => any} [options.getFocusToken] override
 *      the token used for re-focus (e.g. a row index instead of the id)
 * @param {(token: any, direction: -1|1) => void} [options.onNest] left/right
 *      handler for trees
 * @returns {{ onHandleKeyDown: (ev: KeyboardEvent, token: any) => void,
 *      setPendingFocus: (token: any) => void }}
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
