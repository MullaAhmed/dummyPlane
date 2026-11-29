/**
 * Excalidraw pans and zooms on a wheel whose target is a textarea (xterm's
 * input sits over the terminal's cursor). Over a Fleet's field the
 * wheel belongs to the field: it stops here, before the container. A ctrl
 * (or meta) wheel, a pinch, is a zoom and goes on to the canvas, as over the
 * other nodes: stopped here, it would scale the whole window instead.
 */
export function keepFieldWheel(node: HTMLElement): () => void {
  const onWheel = (event: Event) => {
    const { ctrlKey, metaKey } = event as WheelEvent;
    if (event.target instanceof HTMLTextAreaElement && !ctrlKey && !metaKey) event.stopPropagation();
  };
  node.addEventListener("wheel", onWheel);
  return () => node.removeEventListener("wheel", onWheel);
}
