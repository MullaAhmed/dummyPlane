// Excalidraw 0.18.1 asks for a frame, on every frame, for as long as a canvas is open: its laser pointer looks for the
// trails of the people who share the canvas, with nobody there too. Nothing is drawn by it, and nothing ever rests: each
// of those frames also goes through every box that scrolls and every row watched for being in sight, which with 40 chats
// on a canvas took a tenth of a processor core while nobody touched anything (2026-12-20). With nobody else on the
// canvas it now looks once a second; as soon as there is somebody, on every frame, as before.
// Re-check the pattern when upgrading Excalidraw: a rewrite that finds nothing fails the build instead of quietly
// bringing the frames back.

/** Excalidraw's own bundles, dev and prod: the only modules rewritten. */
const BUNDLE = /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](dev|prod)[\\/]index\.js$/;

/** `LaserTrails.onFrame`, whose one line is `this.updateCollabTrails();`, in dev or minified: up to its opening brace. */
const ON_FRAME = /onFrame\(\)\s*\{(?=\s*this\.updateCollabTrails\(\);?\s*\})/g;

/** How long it rests with nobody else on the canvas (ms). */
const REST = 1000;

// A frame's handler that answers true is not called again until it is started again; one that was stopped meanwhile (the
// canvas closed) stays so.
const RESTED = `if (this.app.state.collaborators.size === 0) { const handler = this.animationFrameHandler; setTimeout(() => { if (handler.targets.get(this)?.stopped === false) handler.start(this); }, ${REST}); return true; }`;

/**
 * The bundle's code with the laser pointer at rest while nobody shares the canvas; throws when the pattern is not there
 * exactly once (another Excalidraw version).
 * @param {string} code
 * @param {string} id
 * @returns {string}
 */
export function restLaser(code, id) {
  const found = code.match(ON_FRAME)?.length ?? 0;
  if (found !== 1) throw new Error(`excalidraw-idle-frames: expected one laser frame in ${id}, found ${found}`);
  return code.replace(ON_FRAME, (head) => `${head}${RESTED}`);
}

/**
 * The rewrite as a plugin, for Vite's build and for its dependency pre-bundling
 * in dev (rolldown), which the app's own plugins never see.
 * @returns {{ name: string, transform: (code: string, id: string) => { code: string, map: null } | null }}
 */
export function excalidrawIdleFrames() {
  return {
    name: "excalidraw-idle-frames",
    transform(code, id) {
      return BUNDLE.test(id) ? { code: restLaser(code, id), map: null } : null;
    },
  };
}
