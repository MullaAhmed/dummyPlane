// What a page may not do in a tab an agent works in (`rules::AGENT_LOCKS`). The host adds it to every document of such a
// tab, frames included, before the page's own scripts; in a person's tab it goes in before an agent's first act there.
// - No passkey or Windows Hello request: `navigator.credentials` refuses every call, in every realm the page can reach,
//   and so do the methods of `CredentialsContainer` itself; `PublicKeyCredential` is gone.
// - No print dialog, no payment sheet.
// - Every window of the page's own is locked as soon as the page can reach it: a frame by `contentWindow` or
//   `contentDocument`, by `window[n]` or `frames[n]` (all child windows are locked again after each insertion into the
//   page, and when the page changes), and the window `window.open` hands back (`__dpLock`, called by the WebRTC lock's
//   wrapper of `window.open`).
// This is the second wall: the app's virtual authenticator (CDP WebAuthn) stands behind it, out of the page's reach.
(() => {
  const refuse = function () {
    return Promise.reject(new DOMException("dummyPlane: an agent's tab makes no passkey or sign-in request.", "NotAllowedError"));
  };
  const credentials = Object.freeze({ get: refuse, create: refuse, store: refuse, preventSilentAccess: refuse });
  const fix = (o, k, v) => {
    try {
      Object.defineProperty(o, k, { get: () => v, set: () => {}, configurable: false, enumerable: false });
    } catch (e) {}
  };
  const value = (o, k, v) => {
    try {
      Object.defineProperty(o, k, { value: v, writable: false, configurable: false, enumerable: false });
    } catch (e) {}
  };
  // The child windows found to be another site's. Asking one of them for anything of its own throws, which is slow, and
  // this runs after every insertion: while it is still another site's (its tag reads as undefined, without a throw; a
  // window of the page's own site says "Window"), it is left alone. One that is the page's site again is locked.
  const foreign = new WeakSet();
  // Bound before the page's scripts: it cannot answer in their place.
  const isForeign = foreign.has.bind(foreign);
  const addForeign = foreign.add.bind(foreign);
  const tag = Symbol.toStringTag;
  const children = (w) => {
    try {
      for (let i = 0; i < w.length; i++) {
        let child;
        try {
          child = w[i];
          if (child[tag] === undefined && isForeign(child)) continue;
        } catch (e) {}
        if (lock(child) === false) addForeign(child);
      }
    } catch (e) {}
  };
  // The window a node belongs to (a method of one realm may be called on a node of another).
  const windowOf = (node, w) => {
    try {
      const doc = node && (node.ownerDocument || node);
      return (doc && doc.defaultView) || w;
    } catch (e) {
      return w;
    }
  };
  // After anything that may put a frame into the page, its child windows are locked before the page can use them.
  const after = (w, proto, names) => {
    if (!proto) return;
    for (const k of names) {
      const d = Object.getOwnPropertyDescriptor(proto, k);
      if (!d) continue;
      try {
        if (typeof d.value === "function") {
          const f = d.value;
          Object.defineProperty(proto, k, {
            value: { [k]() { const r = f.apply(this, arguments); children(windowOf(this, w)); return r; } }[k],
            writable: true,
            configurable: false,
            enumerable: d.enumerable,
          });
        } else if (d.set) {
          const set = d.set;
          Object.defineProperty(proto, k, {
            get: d.get,
            set(v) { set.call(this, v); children(windowOf(this, w)); },
            configurable: false,
            enumerable: d.enumerable,
          });
        }
      } catch (e) {}
    }
  };
  const lock = (w) => {
    try {
      if (!w || w.__dpLocked) return;
    } catch (e) {
      // Another site's window: its own process, locked by its own document and the host.
      return false;
    }
    try {
      value(w, "__dpLocked", true);
      value(w, "__dpLock", lock);
      const C = w.CredentialsContainer;
      if (C && C.prototype) for (const k of ["get", "create", "store", "preventSilentAccess"]) value(C.prototype, k, refuse);
      try { if (w.Navigator) fix(w.Navigator.prototype, "credentials", credentials); } catch (e) {}
      try { fix(w.navigator, "credentials", credentials); } catch (e) {}
      for (const k of ["PublicKeyCredential", "CredentialsContainer", "PaymentRequest"]) fix(w, k, undefined);
      value(w, "print", function print() {});
      for (const name of ["HTMLIFrameElement", "HTMLFrameElement", "HTMLObjectElement"]) {
        const proto = w[name] && w[name].prototype;
        if (!proto) continue;
        for (const k of ["contentWindow", "contentDocument"]) {
          const d = Object.getOwnPropertyDescriptor(proto, k);
          if (!d || !d.get) continue;
          const get = d.get;
          try {
            Object.defineProperty(proto, k, {
              get() {
                const v = get.call(this);
                try { lock(k === "contentWindow" ? v : v && v.defaultView); } catch (e) {}
                return v;
              },
              configurable: false,
              enumerable: d.enumerable,
            });
          } catch (e) {}
        }
      }
      after(w, w.Node && w.Node.prototype, ["appendChild", "insertBefore", "replaceChild"]);
      after(w, w.Element && w.Element.prototype, ["append", "prepend", "after", "before", "replaceWith", "replaceChildren", "insertAdjacentElement", "insertAdjacentHTML", "setHTMLUnsafe", "innerHTML", "outerHTML"]);
      after(w, w.Document && w.Document.prototype, ["write", "writeln", "append", "prepend", "replaceChildren"]);
      after(w, w.DocumentFragment && w.DocumentFragment.prototype, ["append", "prepend", "replaceChildren"]);
      after(w, w.ShadowRoot && w.ShadowRoot.prototype, ["innerHTML", "setHTMLUnsafe"]);
      try {
        new w.MutationObserver(() => children(w)).observe(w.document, { childList: true, subtree: true });
      } catch (e) {}
      children(w);
    } catch (e) {}
  };
  lock(window);
})();
