/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */

/**
 * Web only: swallows the one `click` that ends a drag over a pager.
 *
 * On Android and iOS gesture handler cancels the touchables under a pan
 * when it activates, so a drag that starts on a button never presses it. On
 * web it does not: the browser still sends `click` when the pointer goes up
 * over the element it went down on, however far it travelled, and React
 * Native Web presses on that click. This listens in the capture phase on
 * the pager's element:
 *
 * - `pointerdown` inside it records where that pointer went down;
 * - a move of `activationDistance` or more from there marks the pointer as
 *   dragged (the pan activates on a horizontal move of that distance, so
 *   every pan activation is covered);
 * - `pointerup` of a dragged pointer arms suppression for that pointer's
 *   own `click`, which the browser dispatches in the same task; it is
 *   disarmed after that task either way;
 * - that click is stopped (`stopPropagation` + `preventDefault`) before
 *   React sees it.
 *
 * The suppression belongs to the originating pointer: a click from another
 * pointer, or with no pointer at all (keyboard, or assistive technology,
 * which clicks with `detail` 0), is never blocked and never uses it up.
 *
 * Returns the cleanup.
 */
export function installSwipeClickShield(
    element: HTMLElement,
    activationDistance: number,
): () => void {
    const document = element.ownerDocument;
    /** Pointers that went down in the element: start and whether dragged. */
    const pointers = new Map<
        number,
        { readonly x: number; readonly y: number; dragged: boolean }
    >();
    /** The dragged pointer whose click is due in this task, if any. */
    let armed: number | null = null;

    const onPointerDown = (event: PointerEvent) => {
        pointers.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
            dragged: false,
        });
    };
    const onPointerMove = (event: PointerEvent) => {
        const pointer = pointers.get(event.pointerId);
        if (!pointer || pointer.dragged) return;
        pointer.dragged =
            Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >=
            activationDistance;
    };
    const onPointerUp = (event: PointerEvent) => {
        const pointer = pointers.get(event.pointerId);
        pointers.delete(event.pointerId);
        if (!pointer) return;
        const dragged =
            pointer.dragged ||
            Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >=
                activationDistance;
        if (!dragged) return;
        const id = event.pointerId;
        armed = id;
        setTimeout(() => {
            if (armed === id) armed = null;
        }, 0);
    };
    const onPointerCancel = (event: PointerEvent) => {
        pointers.delete(event.pointerId);
    };
    const onClick = (event: MouseEvent) => {
        // Keyboard and assistive technology clicks carry no pointer.
        if (event.detail === 0 || armed === null) return;
        // `click` is a PointerEvent with the pointer's id in current
        // browsers; where it is a plain MouseEvent, the armed pointer's
        // click is the one in this task.
        const pointerId = (event as Partial<PointerEvent>).pointerId;
        if (pointerId !== undefined && pointerId !== armed) return;
        armed = null;
        event.stopPropagation();
        event.preventDefault();
    };

    element.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    element.addEventListener("click", onClick, true);
    return () => {
        element.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("pointermove", onPointerMove, true);
        document.removeEventListener("pointerup", onPointerUp, true);
        document.removeEventListener("pointercancel", onPointerCancel, true);
        element.removeEventListener("click", onClick, true);
    };
}
