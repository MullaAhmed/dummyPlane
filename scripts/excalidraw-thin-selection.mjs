// Excalidraw 0.18.1 outlines the embeddable being worked in (a terminal one types
// into) 4px wide, against 1px for any other selection: in the dark palettes, a
// thick off-white band that hides what sits beside the terminal (its edit tab).
// The width is a constant of its renderer, out of reach of CSS, so the bundle
// is rewritten as it is read: the active one gets the 1px of any selection.
// Re-check the pattern when upgrading Excalidraw: a rewrite that finds nothing
// fails the build instead of silently keeping the thick band.

/** Excalidraw's own bundles, dev and prod: the only modules rewritten. */
const BUNDLE = /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](dev|prod)[\\/]index\.js$/;

/** `lineWidth = (activeEmbeddable ? 4 : 1)` in dev, `lineWidth=(p?4:1)` once minified. */
const ACTIVE_WIDTH = /lineWidth\s*=\s*\(\s*[\w$]+\s*\?\s*4\s*:\s*1\s*\)/g;

/**
 * The bundle's code with the active embeddable outlined 1px wide; throws when
 * the pattern is not there exactly once (another Excalidraw version).
 * @param {string} code
 * @param {string} id
 * @returns {string}
 */
export function thinActiveSelection(code, id) {
  const found = code.match(ACTIVE_WIDTH)?.length ?? 0;
  if (found !== 1) throw new Error(`excalidraw-thin-selection: expected one active-embeddable outline in ${id}, found ${found}`);
  return code.replace(ACTIVE_WIDTH, "lineWidth = (1)");
}

// One frame round a selected node. Excalidraw boxes any selected element 4px out,
// square; a dummyPlane node (an embeddable with a `dummyplane://` link) has rounded
// corners and, for most kinds, a frame of its own in the accent, so a selected one
// stood in two frames. Its box is drawn on its edge instead, rounded as it is: in
// the 1px of the scene that Excalidraw keeps between an embeddable's bounds and
// what it holds and half a pixel under it (no seam between the two at a scale of
// 150 %), so that box and frame read as one line at every zoom, and a kind
// with no selected frame of its own (a board, a file) still has one. The resize
// handles stand on its corners, and are pressed where they are drawn (both read
// getTransformHandles); a side is grabbed on that line and a little out of it.
// Not up to FAR zoom, where terminals and Fleets are cards of another shape
// (src/nodes/far/farAt.ts): there the box is Excalidraw's own.

/** The zoom up to which a node may be its card: FAR_OUT of src/nodes/far/farAt.ts. */
export const FAR = 0.48;

/** The line, in the scene's pixels, its outer side on the element's bounds. */
const LINE = 1.5;
/** A node's corner (`rounded-xl`, src/index.css), 1px in from those bounds, at the line's middle. */
const CORNER = 17 - LINE / 2;

const nearNode = (element, zoom) => `(${element}.type==="embeddable"&&!!${element}.link?.startsWith("dummyplane://")&&${zoom}.value>${FAR})`;

const ID = String.raw`[\w$]+`;
const S = String.raw`\s*`;
const VOID = String.raw`void\s+0`;

/** What each module of the bundle holds of it, each to be found exactly once. */
const HUG = {
  /** The selections to outline: `padding: element.id === appState.croppingElementId || isImageElement(element) ? 0 : void 0`. */
  box: [
    new RegExp(`(padding:${S}(${ID})\\.id${S}===${S}(${ID})\\.croppingElementId${S}\\|\\|${S}${ID}\\(\\2\\)${S}\\?${S}0${S}:${S})${VOID}`, "g"),
    (_, head, element, state) => `${head}${nearNode(element, `${state}.zoom`)} ? -${LINE / 2} * ${state}.zoom.value : void 0, onEdge: ${nearNode(element, `${state}.zoom`)}`,
  ],
  /** The outline's width, once the active one's is thin. */
  width: [/lineWidth = \(1\)(\s*\/\s*([\w$]+)\.zoom\.value)/g, (_, zoomed) => `lineWidth = ONEDGE ? ${LINE} : (1)${zoomed}`],
  /** The outline's stroke: strokeRectWithRotation(context, x1 - pad, y1 - pad, width + pad * 2, height + pad * 2, cx, cy, angle). */
  stroke: [
    new RegExp(`(\\(${S}${ID},${S}${ID}${S}-${S}(${ID}),${S}${ID}${S}-${S}\\2,${S}${ID}${S}\\+${S}\\2${S}\\*${S}2,${S}${ID}${S}\\+${S}\\2${S}\\*${S}2,${S}${ID},${S}${ID},${S}${ID})(${S}\\))`, "g"),
    (_, head, _pad, end) => `${head}, false, ONEDGE ? ${CORNER} : 0${end}`,
  ],
  /** getTransformHandles' margin and spacing, 0 for an image: its handles stand on its corners. */
  handles: [
    new RegExp(`(:${S}${ID}\\((${ID})\\)${S}\\?${S}0${S}:${S}${ID};${S}return ${ID}\\(${S}${ID}\\(\\2,${S}${ID},${S}(?:true|!0)\\),${S}\\2\\.angle,${S}(${ID}),${S}${ID},${S}${ID},${S})(${ID})(,${S})(${ID}\\(\\2\\)${S}\\?${S}0${S}:${S})${VOID}`, "g"),
    (_, head, element, zoom, margin, comma, image) => `${head}${nearNode(element, zoom)} ? 0 : ${margin}${comma}${image}${nearNode(element, zoom)} ? 0 : void 0`,
  ],
  /** resizeTest's distance from an element's edge to the line its side is grabbed by. */
  side: [
    new RegExp(`(${ID}${S}=${S}${ID}\\((${ID})\\)${S}\\?${S}0${S}:${S})(${ID}${S}/${S}(${ID})\\.value)`, "g"),
    (_, head, element, spacing, zoom) => `${head}${nearNode(element, zoom)} ? 2 / ${zoom}.value : ${spacing}`,
  ],
};

/** The parameter of renderSelectionBorder that holds the selection: `var renderSelectionBorder = (context, appState, elementProperties)`, whose first line takes `activeEmbeddable` out of it. */
const SELECTION = new RegExp(`activeEmbeddable(?:${S}:${S}${ID})?${S}\\}${S}=${S}(${ID})`, "g");

/**
 * The module's code with a selected node framed once, and how many of each place it rewrote.
 * @param {string} code
 * @returns {{ code: string, found: Record<string, number> }}
 */
export function frameNodeOnce(code) {
  const found = {};
  let framed = code;
  for (const [name, [pattern, by]] of Object.entries(HUG)) {
    found[name] = 0;
    framed = framed.replace(pattern, (...match) => {
      found[name] += 1;
      return by(...match);
    });
  }
  const selections = [...code.matchAll(SELECTION)];
  if (found.width > 0 || found.stroke > 0) {
    if (selections.length !== 1) throw new Error(`excalidraw-thin-selection: expected one reading of a selection, found ${selections.length}`);
    framed = framed.replaceAll("ONEDGE", `${selections[0][1]}.onEdge`);
  }
  return { code: framed, found };
}

/** Every module of Excalidraw's bundles: the handles are in one of its chunks. */
const MODULE = /[\\/]@excalidraw[\\/]excalidraw[\\/]dist[\\/](dev|prod)[\\/][^\\/]+\.js$/;

/**
 * The rewrites as a plugin, for Vite's build and for its dependency pre-bundling
 * in dev (rolldown), which the app's own plugins never see. Once the bundle is
 * read, each place must have been found exactly once, or the build fails.
 * @returns {import("./excalidraw-thin-selection.d.mts").ThinSelectionPlugin}
 */
export function excalidrawThinSelection() {
  let total;
  const none = () => Object.fromEntries(Object.keys(HUG).map((name) => [name, 0]));
  return {
    name: "excalidraw-thin-selection",
    buildStart() {
      total = undefined;
    },
    transform(code, id) {
      if (!MODULE.test(id)) return null;
      const thin = BUNDLE.test(id) ? thinActiveSelection(code, id) : code;
      const { code: framed, found } = frameNodeOnce(thin);
      total ??= none();
      for (const name of Object.keys(found)) total[name] += found[name];
      return framed === code ? null : { code: framed, map: null };
    },
    buildEnd(error) {
      if (error || !total || Object.values(total).every((count) => count === 1)) return;
      throw new Error(`excalidraw-thin-selection: expected each place of a selected node's frame once in Excalidraw's bundle, found ${JSON.stringify(total)}`);
    },
  };
}
