/** The press given to the canvas in place of the control or the header it was on, which never hears it; the canvas then keeps the pointer (Excalidraw captures it). */
export function handToCanvas(event: PointerEvent, canvas: Element, shiftKey: boolean) {
  event.preventDefault();
  event.stopImmediatePropagation();
  const { pointerId, pointerType, isPrimary, pressure, button, buttons, clientX, clientY, screenX, screenY } = event;
  canvas.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary, pressure, button, buttons, clientX, clientY, screenX, screenY, shiftKey }),
  );
}
