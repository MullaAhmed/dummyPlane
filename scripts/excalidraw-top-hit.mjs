// Excalidraw 0.18.1 finds what a press, a drag or a right click is on by the
// order of its scene. A chat card grown for a question lies over its neighbours
// whatever that order is (src/nodes/terminal/askRoom.ts), and putting it last in
// the scene would move its element in the page: the words typed in it would lose
// the keyboard, its conversation its place. So Excalidraw's one hit test, which
// all the others ask, hands what it found to `globalThis.dpTopHit` when there is
// one (src/canvas/grownOnTop.ts): with a grown card among them, only that card.
// Its bundle is rewritten as it is read, like the link icon's
// (excalidraw-link-icon.mjs). Re-check the pattern when upgrading Excalidraw: a
// bundle where it is not found exactly once fails the build instead of quietly
// letting a press through to the card underneath.

/** Every module of Excalidraw's bundles, dev and prod. */
const BUNDLE_FILE = /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](dev|prod)[\\/][^\\/]+\.js$/;

/** `getElementsAtPosition(x, y, includeBoundTextElement = false, includeLockedElements = false) {`, in dev or minified. */
const HITS = /getElementsAtPosition(\(\s*([\w$]+)\s*,\s*([\w$]+)\s*,\s*([\w$]+)\s*=\s*(?:false|!1)\s*,\s*([\w$]+)\s*=\s*(?:false|!1)\s*\)\s*\{)/g;

/**
 * The module's code with that hit test asked through `dpTopHit`, and how many it found (0 in the modules without it).
 * @param {string} code
 * @returns {{ code: string, found: number }}
 */
export function askTopHit(code) {
  let found = 0;
  const asked = code.replace(HITS, (_, head, x, y, text, locked) => {
    found += 1;
    const hits = `this.dpElementsAtPosition(${x},${y},${text},${locked})`;
    return `getElementsAtPosition${head}return globalThis.dpTopHit?globalThis.dpTopHit(${hits}):${hits}}dpElementsAtPosition${head}`;
  });
  return { code: asked, found };
}

/**
 * The rewrite as a plugin, for Vite's build and for its dependency pre-bundling in dev (rolldown).
 * @returns {import("./excalidraw-top-hit.d.mts").TopHitPlugin}
 */
export function excalidrawTopHit() {
  let seen = false;
  let found = 0;
  return {
    name: "excalidraw-top-hit",
    buildStart() {
      seen = false;
      found = 0;
    },
    transform(code, id) {
      if (!BUNDLE_FILE.test(id)) return null;
      seen = true;
      const asked = askTopHit(code);
      if (asked.found === 0) return null;
      found += asked.found;
      return { code: asked.code, map: null };
    },
    buildEnd(error) {
      if (error || !seen || found === 1) return;
      throw new Error(`excalidraw-top-hit: expected one getElementsAtPosition in Excalidraw's bundle, found ${found}`);
    },
  };
}
