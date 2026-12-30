// The app's background under the page. In the app's window the page is a frame of another origin: were it
// see-through, its menus and its field could blur nothing of what is behind them. So the app sends the background as it
// draws it round the page (src/chat/client/ground.ts: the picture, dimmed, blurred and tinted once, as bytes) and where it stands
// from the page's own corner; it is one still picture under everything, and no filter runs as the page scrolls.
// `html[data-dp-ground]` while it stands (./cohesive.css clears the page's own grounds then). None is sent on a plain
// background: the page is then as it always was.
//
// A paired browser's page has no window round it to line up with: it is told of the background instead (`drawn`,
// src/webAccess/ground.ts) and draws it as the canvas does, the person's own file asked of the server by its name, with
// their Dim and Blur, and one pane of the app's glass over it (--dp-pane over --dp-over-blur, sent with the colours),
// which alone is frosted. In the whole app's Chats tab, which frames the page at its own address, the picture is laid
// where the window round it lays its own, so that one picture runs from the tab into the page.

type At = { x: number; y: number; width: number; height: number };
/** The background as a browser draws it: a built-in's CSS or the person's file, and the glass the page lies on. */
export type DrawnGround = { picture: string | null; file: string | null; dim: number; blur: number; canvas: string };
export type GroundMessage = { dp: "ground"; at?: At | null; picture?: { width: number; height: number; pixels: ArrayBuffer }; drawn?: DrawnGround | null };

/** The names the app gives a picture of the person's (src-tauri/src/commands/background.rs): nothing else is asked for. */
const FILE = /^bg-\d+(-\d+)?\.(png|jpg|webp)$/;

/**
 * The box the picture covers, overscanned by twice its blur as index.css draws it: the page's window, or, in a frame of
 * the same address (another's cannot be read, and says none), the window round the frame.
 */
function across(win: Window, blur: number) {
  const frame = win.frameElement;
  const at = frame?.getBoundingClientRect();
  const { innerWidth: width, innerHeight: height } = frame ? win.parent : win;
  return { left: `${-(at?.left ?? 0) - 2 * blur}px`, top: `${-(at?.top ?? 0) - 2 * blur}px`, width: `${width + 4 * blur}px`, height: `${height + 4 * blur}px` };
}

/** Takes what the app says of its background to a browser: the picture and the one pane over it, or nothing. */
function drawnUnder(doc: Document) {
  let layers: HTMLElement | null = null;
  let blurred = 0;
  const place = () => {
    const picture = layers?.firstElementChild as HTMLElement | null | undefined;
    if (picture && doc.defaultView) Object.assign(picture.style, across(doc.defaultView, blurred));
  };
  doc.defaultView?.addEventListener("resize", place);
  return (drawn: DrawnGround | null) => {
    const image = drawn?.file ? (FILE.test(drawn.file) ? `url("/dp/ground?name=${drawn.file}")` : null) : drawn?.picture;
    if (!drawn || !image) {
      layers?.remove();
      layers = null;
      delete doc.documentElement.dataset.dpGround;
      return;
    }
    if (!layers) {
      layers = doc.createElement("div");
      layers.dataset.dpGroundPicture = "";
      layers.setAttribute("aria-hidden", "true");
      layers.append(doc.createElement("div"), doc.createElement("div"), doc.createElement("div"));
    }
    const [picture, scrim, pane] = layers.children as unknown as [HTMLElement, HTMLElement, HTMLElement];
    Object.assign(layers.style, { inset: "0", overflow: "hidden" });
    blurred = drawn.blur;
    Object.assign(picture.style, { position: "absolute", backgroundColor: drawn.canvas, backgroundImage: image, backgroundSize: "cover", backgroundPosition: "center", backgroundRepeat: "no-repeat", filter: drawn.blur > 0 ? `blur(${drawn.blur}px)` : "" });
    // Dim: the canvas' colour over the picture.
    Object.assign(scrim.style, { position: "absolute", inset: "0", backgroundColor: drawn.canvas, opacity: String(drawn.dim) });
    // The one glass, of the tokens the colours brought: it follows the person's Opacity and Frost with them.
    Object.assign(pane.style, { position: "absolute", inset: "0", backgroundColor: "var(--dp-pane)", backdropFilter: "var(--dp-over-blur)" });
    pane.style.setProperty("-webkit-backdrop-filter", "var(--dp-over-blur)");
    if (!layers.isConnected) doc.body.prepend(layers);
    place();
    doc.documentElement.dataset.dpGround = "";
  };
}

/** The most pixels a picture may have: the app's own bound (src/theme/frosted.ts), with room. */
const MOST = 5_000_000;
const isAt = (at: unknown): at is At => typeof at === "object" && at !== null && ["x", "y", "width", "height"].every((side) => Number.isFinite((at as Record<string, unknown>)[side]));

/** Takes what the app says of its background, and holds it under the page. */
export function holdGround(doc: Document) {
  let canvas: HTMLCanvasElement | null = null;
  const under = drawnUnder(doc);
  return (message: GroundMessage) => {
    if (message.drawn !== undefined) return under(message.drawn);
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
