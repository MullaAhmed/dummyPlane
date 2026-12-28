// Excalidraw 0.18.1 deletes the selection in one action, whatever asked for it:
// Delete, Backspace, its menu, and Ctrl+X once it has copied. By the time the
// app hears of the change it cannot be taken back whole: the agents that needed
// no question are gone, and the arrows of the one that did were freed in place,
// in the very elements the app would compare with. So the action first asks
// `globalThis.dpAskDelete`, when there is one (src/canvas/deleteAsk.ts), and
// does nothing when it answers true: the app asks the user, the canvas untouched.
// Its bundle is rewritten as it is read, like the hit test's
// (excalidraw-top-hit.mjs). Re-check the pattern when upgrading Excalidraw: a
// bundle where it is not found exactly once fails the build instead of quietly
// letting a delete through unasked. A build whose own list of plugins lacks this
// one gets no such failure: the module says it was rewritten (`dpAsksDelete`),
// and the app logs it when it was not.

/** Every module of Excalidraw's bundles, dev and prod. */
const BUNDLE_FILE = /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](dev|prod)[\\/][^\\/]+\.js$/;

/** `name: "deleteSelectedElements", …, perform: (elements, appState, formData, app) => {`, in dev or minified. */
const DELETE = /name:\s*"deleteSelectedElements"[^()]*perform:\s*\(\s*([\w$]+)\s*,\s*([\w$]+)\s*,\s*[\w$]+\s*,\s*[\w$]+\s*\)\s*=>\s*\{/g;

/**
 * The module's code with that action asking first, and how many it found (0 in the modules without it).
 * @param {string} code
 * @returns {{ code: string, found: number }}
 */
export function askDelete(code) {
  let found = 0;
  const asked = code.replace(DELETE, (head, elements, appState) => {
    found += 1;
    return `${head}if(globalThis.dpAskDelete&&globalThis.dpAskDelete(${elements},${appState}))return false;`;
  });
  return { code: found > 0 ? `globalThis.dpAsksDelete=true;${asked}` : asked, found };
}

/**
 * The rewrite as a plugin, for Vite's build and for its dependency pre-bundling in dev (rolldown).
 * @returns {import("./excalidraw-ask-delete.d.mts").AskDeletePlugin}
 */
export function excalidrawAskDelete() {
  let seen = false;
  let found = 0;
  return {
    name: "excalidraw-ask-delete",
    buildStart() {
      seen = false;
      found = 0;
    },
    transform(code, id) {
      if (!BUNDLE_FILE.test(id)) return null;
      seen = true;
      const asked = askDelete(code);
      if (asked.found === 0) return null;
      found += asked.found;
      return { code: asked.code, map: null };
    },
    buildEnd(error) {
      if (error || !seen || found === 1) return;
      throw new Error(`excalidraw-ask-delete: expected one deleteSelectedElements action in Excalidraw's bundle, found ${found}`);
    },
  };
}
