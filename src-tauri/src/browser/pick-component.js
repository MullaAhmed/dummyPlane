// The React component that drew the element, and its file, where the page is a development build that keeps them (`pick.rs`).
// React's own notes are only seen from the page's world, so this one reading runs there: whatever it answers is the
// page's word, bounded and checked by the host as such.
function () {
  try {
    let fiber = null;
    for (let el = this, n = 0; el && !fiber && n < 12; el = el.parentElement, n++) {
      const key = Object.keys(el).find((name) => name.startsWith("__reactFiber$") || name.startsWith("__reactInternalInstance$"));
      if (key) fiber = el[key];
    }
    // Only a development build has it: elsewhere the names are a bundler's letters.
    if (!fiber || !("_debugOwner" in fiber)) return null;
    const nameOf = (type) => (typeof type === "function" ? type.displayName || type.name : type && typeof type === "object" ? type.displayName || nameOf(type.render || type.type) : null) || null;
    const fileOf = (at) => {
      if (at._debugSource && at._debugSource.fileName) return { file: String(at._debugSource.fileName), line: at._debugSource.lineNumber };
      // React 19 keeps where the element was written as a stack: its first line outside of the libraries. The line there is
      // one of the file as served, not as written, so only the file is told.
      const stack = at._debugStack && String(at._debugStack.stack || "");
      for (const line of (stack || "").split("\n")) {
        const found = /((?:https?|webpack-internal|file|rsc):\/\/[^\s)]+?):\d+:\d+\)?$/.exec(line.trim());
        if (found && !/node_modules|\/\.vite\/deps|react[-_.]?(dom|jsx|stack)/i.test(found[1])) return { file: found[1], line: null };
      }
      return null;
    };
    let name = null;
    let source = null;
    for (let at = fiber, n = 0; at && n < 80 && !(name && source); at = at.return, n++) {
      source = source || fileOf(at);
      name = name || nameOf(at.type);
    }
    return JSON.stringify({ component: name, file: source && source.file, line: source && source.line });
  } catch {
    return null;
  }
}
