/**
 * A Mermaid diagram of an agent's text as a picture: turned into plain Excalidraw shapes, as an agent's drawing is
 * (`@/mcp/drawTools`), then into an SVG shown by an <img>, where nothing of it can run, be pressed or be fetched.
 */
import type { Theme } from "@/app/theme";

/** Longer is no picture to read in a conversation; Mermaid itself would take seconds for it. */
const MAX_SOURCE = 5_000;

/**
 * What may make Mermaid fetch something, or change how it draws, while it lays the diagram out in the page: an address, a
 * picture (`@{ img: … }`, `![…]`), settings and styles of its own (`%%{init}%%`, a front matter, `url(`), HTML in a label
 * (a line break aside). Such a diagram stays its source.
 */
const NOT_DRAWN = /\/\/|!\[|@\{|%%\{|^\s*---\s*$|url\s*\(|@import|&#?\w+;|<(?!br\s*\/?>)[/!]?[a-z]/im;
/** A class's kind (`<<interface>>`), which is no HTML. */
const KIND = /<<\w+>>/g;

export const canDraw = (source: string) => source.trim() !== "" && source.length <= MAX_SOURCE && !NOT_DRAWN.test(source.replace(KIND, ""));

export interface DiagramPicture {
  url: string;
  width: number;
  height: number;
}

/** The pictures made, by theme and source, the last ones: a conversation drawn again does not lay them out again. */
const made = new Map<string, Promise<DiagramPicture | null>>();
const KEPT = 40;

/** Null for one that cannot be drawn: its source is shown. */
export function pictureOf(source: string, theme: Theme): Promise<DiagramPicture | null> {
  if (!canDraw(source)) return Promise.resolve(null);
  const key = `${theme}\n${source}`;
  let picture = made.get(key);
  if (!picture) {
    if (made.size >= KEPT) made.delete(made.keys().next().value!);
    made.set(key, (picture = draw(source, theme).catch((error: unknown) => (console.info("a diagram is shown as its source", error), null))));
  }
  return picture;
}

async function draw(source: string, theme: Theme): Promise<DiagramPicture | null> {
  // Mermaid comes with the first diagram, in a chunk of its own: never with the app.
  const [{ parseMermaidToExcalidraw }, { convertToExcalidrawElements, exportToSvg }] = await Promise.all([import("@excalidraw/mermaid-to-excalidraw"), import("@excalidraw/excalidraw")]);
  const { elements, files } = await parseMermaidToExcalidraw(source);
  if (elements.length === 0) return null;
  // A link of the diagram's would lead nowhere from a picture.
  const shapes = convertToExcalidrawElements(elements).map((shape) => ({ ...shape, link: null }));
  const svg = await exportToSvg({ elements: shapes, files: files ?? null, exportPadding: 8, appState: { exportBackground: false, exportWithDarkMode: theme === "dark" } });
  const [width, height] = [svg.width.baseVal.value, svg.height.baseVal.value];
  if (!width || !height) return null;
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`, width, height };
}
