// The app's background under the page, in the app's own window alone. The page is a frame of another origin: were it
// see-through, its menus and its field could blur nothing of what is behind them. So the app sends the background as it
// draws it round the page (src/chat/client/ground.ts: the picture, dimmed, blurred and tinted once, as bytes) and where it stands
// from the page's own corner; it is one still picture under everything, and no filter runs as the page scrolls.
// `html[data-dp-ground]` while it stands (./cohesive.css clears the page's own grounds then). None is sent on a plain
// background, nor to a browser of the person's: the page is then as it always was.

type At = { x: number; y: number; width: number; height: number };
export type GroundMessage = { dp: "ground"; at: At | null; picture?: { width: number; height: number; pixels: ArrayBuffer } };

/** The most pixels a picture may have: the app's own bound (src/theme/frosted.ts), with room. */
const MOST = 5_000_000;
const isAt = (at: unknown): at is At => typeof at === "object" && at !== null && ["x", "y", "width", "height"].every((side) => Number.isFinite((at as Record<string, unknown>)[side]));

/** Takes what the app says of its background, and holds it under the page. */
export function holdGround(doc: Document) {
  let canvas: HTMLCanvasElement | null = null;
  return (message: GroundMessage) => {
    const { at, picture } = message;
    if (!isAt(at)) {
      canvas?.remove();
      canvas = null;
      delete doc.documentElement.dataset.dpGround;
      return;
    }
    if (picture) {
      const { width, height, pixels } = picture;
      if (!(pixels instanceof ArrayBuffer) || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width * height > MOST || pixels.byteLength !== width * height * 4) return;
      if (!canvas) {
        canvas = doc.createElement("canvas");
        canvas.dataset.dpGroundPicture = "";
        canvas.setAttribute("aria-hidden", "true");
      }
      // Set even to what it was, a size clears it.
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
      if (!canvas.isConnected) doc.body.prepend(canvas);
      doc.documentElement.dataset.dpGround = "";
    }
    if (canvas) Object.assign(canvas.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px`, height: `${at.height}px` });
  };
}
