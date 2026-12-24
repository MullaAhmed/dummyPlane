// The browser-check's own tabs, on top of the agents' locks: the clipboard is the person's (one per window station, not
// per desktop), so no page of the check reads or writes it.
(() => {
  const fix = (o, k) => {
    try {
      Object.defineProperty(o, k, { get: () => undefined, set: () => {}, configurable: false, enumerable: false });
    } catch (e) {}
  };
  try { fix(Navigator.prototype, "clipboard"); } catch (e) {}
  try { fix(navigator, "clipboard"); } catch (e) {}
  fix(window, "ClipboardItem");
  try {
    const exec = Document.prototype.execCommand;
    Object.defineProperty(Document.prototype, "execCommand", {
      value: function execCommand(command) {
        if (/^(copy|cut|paste)$/i.test(String(command))) return false;
        return exec.apply(this, arguments);
      },
      configurable: false,
      writable: false,
    });
  } catch (e) {}
  for (const type of ["copy", "cut", "paste"]) {
    // On the window, in its capture phase: the first to hear the event, before any listener of the document's.
    try { window.addEventListener(type, (e) => { e.stopImmediatePropagation(); e.preventDefault(); }, true); } catch (e) {}
  }
})();
