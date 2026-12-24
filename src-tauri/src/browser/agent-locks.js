// What a page may not do in a tab an agent works in (`rules::AGENT_LOCKS`; the host adds it to every document of such a
// tab, frames included, before the page's own scripts; the agent tools add it to a person's tab before an agent's act):
// no passkey or Windows Hello request (navigator.credentials refuses every call, PublicKeyCredential is gone), no print
// dialog, no payment sheet. A frame's own copy of these is locked too as soon as the page reaches it (a window it opens is a tab of its own, locked by the host). The
// app's virtual authenticator (CDP WebAuthn) stands behind this, so that no request reaches Windows either way.
(() => {
  const refuse = () => Promise.reject(new DOMException("dummyPlane: an agent's tab makes no passkey or sign-in request.", "NotAllowedError"));
  const credentials = Object.freeze({ get: refuse, create: refuse, store: refuse, preventSilentAccess: refuse });
  const fix = (o, k, v) => {
    try {
      Object.defineProperty(o, k, { get: () => v, set: () => {}, configurable: false, enumerable: false });
    } catch (e) {}
  };
  const lock = (w) => {
    try {
      if (!w || w.__dpLocked) return;
      Object.defineProperty(w, "__dpLocked", { value: true, configurable: false, writable: false, enumerable: false });
      try { if (w.Navigator) fix(w.Navigator.prototype, "credentials", credentials); } catch (e) {}
      try { fix(w.navigator, "credentials", credentials); } catch (e) {}
      for (const k of ["PublicKeyCredential", "CredentialsContainer", "PaymentRequest"]) fix(w, k, undefined);
      try { Object.defineProperty(w, "print", { value: function print() {}, configurable: false, writable: false }); } catch (e) {}
      // A frame or a window the page reaches is locked before it is handed over.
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
    } catch (e) {}
  };
  lock(window);
})();
