// Inside the Chat view's client (bundled with t3/bridge.ts). upstream takes a file dropped on a thread; anywhere else in
// the page (its list, its settings) nothing does, and the browser would open the file in the place of the page, or of
// the whole app around it. Heard last, on the window: what the page took is left to it.

export function keepStrayFiles(win: Window): () => void {
  const keep = (event: DragEvent) => {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  };
  win.addEventListener("dragover", keep);
  win.addEventListener("drop", keep);
  return () => {
    win.removeEventListener("dragover", keep);
    win.removeEventListener("drop", keep);
  };
}
