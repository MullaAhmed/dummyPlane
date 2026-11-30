import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { laneCovers } from "@/agents/laneCover";
import { drawingSpot } from "@/agents/placeDrawing";
import { sceneAccess } from "@/agents/sceneAccess";
import { clip } from "@/agents/taskSummary";
import { canvasStore } from "@/canvas/canvasStore";
import { agentDrawings, boxOfElements, drawingAbout, drawingMembers, isSketch } from "@/canvas/drawings";
import { deleteSelection } from "@/canvas/drawnSelection";
import { messages } from "@/i18n";
import { oneLine } from "@/mission/mission";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { listArg } from "./boardTools";
import { fitted, lined } from "./compact";
import { DRAW_TYPES, EXCALIFONT, elementSpecs, finishDrawing, movedBy, PEN_NAMES, roomInEllipses, skeletonsOf, titleSkeleton, type LinkSpec } from "./drawElements";
import { readDrawings, type DrawingRead } from "./drawRead";
import { agentMessages } from "./messages";

/**
 * An agent's drawings on the canvas, for the user to move, edit and explain their thinking with: draw (shapes and
 * arrows, or a Mermaid diagram, turned into plain Excalidraw elements), read_drawings (what is drawn, the user's
 * sketches included) and erase_drawing. A drawing is its elements marked and grouped as one (`@/canvas/drawings`),
 * beside the caller (`@/agents/placeDrawing`), in its workspace on screen or not (`@/agents/sceneAccess`), written
 * as open_board writes its board: one undo step, the view and the keyboard left where they are. The caller redraws
 * or erases only its own drawings: never the user's, nor another agent's.
 */

const t = () => messages(agentMessages);

/** The tools' names: an agent's and a Fleet's lists carry them, a Manager's does not. */
export const DRAW_TOOLS: ReadonlySet<string> = new Set(["draw", "read_drawings", "erase_drawing"]);

/** A drawing's title is a heading: longer ones are clipped. */
const MAX_TITLE = 80;
/** Mermaid's own limit on a diagram's text is 50,000 characters: a sketch is far shorter. */
const MAX_MERMAID = 20_000;
/** A Mermaid diagram bigger than this many elements is no sketch to edit by hand. */
const MAX_MERMAID_ELEMENTS = 1_000;
/** How long a cleared selection still says what the user points at: the time to click into a terminal and ask. */
export const RECENT_SELECTION_MS = 3 * 60_000;
/** A drawing's elements listed when several drawings are read: read_drawings drawing=<id> lists the rest. */
const LISTED_ELEMENTS = 120;
/** Excalidraw measures a text in its font: one not loaded yet is measured in a fallback, its box then too small. */
const FONT_WAIT_MS = 3_000;

/** Their specs, after the outputs' (`./nodeTools.ts`). */
export function drawTools() {
  const d = t().tools;
  return [
    {
      name: "draw",
      description: d.draw,
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: MAX_TITLE, description: d.drawTitle },
          elements: {
            type: "array",
            description: d.drawElements,
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: [...DRAW_TYPES] },
                id: { type: "string", description: d.drawElementId },
                x: { type: "number" },
                y: { type: "number" },
                width: { type: "number" },
                height: { type: "number" },
                label: { type: "string", description: d.drawElementLabel },
                text: { type: "string", description: d.drawElementText },
                start: { type: "string", description: d.drawElementStart },
                end: { type: "string", description: d.drawElementEnd },
                points: { type: "array", items: { type: "array", items: { type: "number" } }, description: d.drawElementPoints },
                color: { type: "string", description: d.drawElementColor(PEN_NAMES()) },
                fill: { type: "string", description: d.drawElementFill(PEN_NAMES()) },
                dashed: { type: "boolean" },
                fontSize: { type: "number", description: d.drawElementFontSize },
              },
              required: ["type"],
            },
          },
          mermaid: { type: "string", description: d.drawMermaid },
          drawing: { type: "string", description: d.drawDrawing },
        },
      },
    },
    {
      name: "read_drawings",
      description: d.readDrawings,
      inputSchema: {
        type: "object",
        properties: { drawing: { type: "string", description: d.readDrawingsDrawing }, all: { type: "boolean", description: d.readDrawingsAll } },
      },
    },
    {
      name: "erase_drawing",
      description: d.eraseDrawing,
      inputSchema: { type: "object", properties: { drawing: { type: "string", description: d.eraseDrawingDrawing } }, required: ["drawing"] },
    },
  ];
}

const text = (raw: unknown) => (typeof raw === "string" ? raw.trim() : "");

/** The caller's workspace, while it is a terminal or a Fleet on its canvas. */
function callerOf(nodeId: string): { workspaceId: string } | ToolResult {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind !== "terminal" && record?.kind !== "fleet") return refused(t().drawings.gone);
  return { workspaceId: record.workspaceId };
}

const isRefusal = (value: object): value is ToolResult => "content" in value;
const onScene = (elements: readonly ExcalidrawElement[], id: string) => elements.some((e) => e.id === id && !e.isDeleted);

/** The caller's drawings, as a refusal lists them: `"<id>" ("<title>")`. */
function ownList(elements: readonly ExcalidrawElement[], nodeId: string): string {
  const own = [...agentDrawings(elements).entries()].filter(([, members]) => drawingAbout(members)?.drawnBy === nodeId);
  return own.map(([id, members]) => (drawingAbout(members)?.title ? `"${id}" ("${drawingAbout(members)!.title}")` : `"${id}"`)).join(", ");
}

/** The members of drawing `id` when it is the caller's; else the refusal that says whose it is, or that there is none. */
function ownDrawing(elements: readonly ExcalidrawElement[], nodeId: string, id: string): ExcalidrawElement[] | ToolResult {
  const d = t().drawings;
  const members = drawingMembers(elements, id);
  const about = drawingAbout(members);
  // A sketch of the user's is read by the id of one of its elements: never theirs to change.
  if (!about && elements.some((e) => e.id === id && isSketch(e))) return refused(d.usersSketch(id));
  if (!about) return refused(d.noSuchDrawing(id, ownList(elements, nodeId)));
  if (about.drawnBy !== nodeId) return refused(d.notYours(id, nodeNameOf(nodesStore.getState().nodes[about.drawnBy]) || ""));
  return members;
}

/** A drawing's id, which is its Excalidraw group's too: short enough for an agent to repeat. */
const newDrawingId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 12);

/** Excalidraw's hand-drawn font loaded before its texts are measured, or after FONT_WAIT_MS all the same. */
async function fontsReady() {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts?.load) return;
  const loads = [fonts.load(`20px Excalifont`), fonts.load(`28px Excalifont`)].map((load) => load.catch(() => []));
  await Promise.race([Promise.all(loads), new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS))]);
}

/**
 * Mermaid sizes each shape for its text as it measures it, and the drawing shows that text in Excalidraw's
 * hand-drawn font, wider than Mermaid's own: Mermaid measures in it too (loaded first, `fontsReady`), or a short
 * label wraps in a shape too narrow for it.
 */
const EXCALIFONT_FAMILY = "Excalifont";
const MERMAID_FONTS = {
  fontFamily: EXCALIFONT_FAMILY,
  themeVariables: { fontFamily: EXCALIFONT_FAMILY },
  sequence: { actorFontFamily: EXCALIFONT_FAMILY, noteFontFamily: EXCALIFONT_FAMILY, messageFontFamily: EXCALIFONT_FAMILY },
};

/** What a Mermaid diagram becomes: Excalidraw skeletons, its namespaces' frames left out; or why it cannot be drawn. */
async function mermaidSkeletons(definition: string): Promise<{ skeletons: ExcalidrawElementSkeleton[]; dropped: string[] } | string> {
  const d = t().drawings;
  // Mermaid loads with the first diagram, in a chunk of its own: never with the app.
  const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
  let result: Awaited<ReturnType<typeof parseMermaidToExcalidraw>>;
  try {
    result = await parseMermaidToExcalidraw(definition, MERMAID_FONTS as never);
  } catch (error) {
    return d.mermaidError(clip(error instanceof Error ? error.message : String(error), 1_500));
  }
  // A diagram the converter does not know comes back as a picture of it: nothing to edit, and no file to keep it in.
  if ((result.files && Object.keys(result.files).length > 0) || result.elements.some((e) => e.type === "image")) return d.mermaidPicture;
  if (result.elements.length === 0) return d.nothing;
  if (result.elements.length > MAX_MERMAID_ELEMENTS) return d.tooMany(result.elements.length, MAX_MERMAID_ELEMENTS);
  const frames = result.elements.filter((e) => e.type === "frame" || e.type === "magicframe");
  const skeletons = result.elements
    .filter((e) => !frames.includes(e))
    .map((e) => {
      const withFont = (label: unknown) => (label && typeof label === "object" ? { label: { fontFamily: EXCALIFONT, ...(label as object) } } : {});
      return { ...(e.type === "text" ? { fontFamily: EXCALIFONT } : {}), ...e, ...withFont((e as { label?: unknown }).label) } as ExcalidrawElementSkeleton;
    });
  return { skeletons: roomInEllipses(skeletons), dropped: frames.map((frame) => d.droppedFrame((frame as { name?: string }).name ?? "")) };
}

/** Calls run one at a time: two drawings of one turn would take the same free spot. */
let chain: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(run);
  chain = next.catch(() => undefined);
  return next;
}

/**
 * draw: a new drawing beside the caller, or one of its own redrawn where it stands. Everything is checked before
 * anything is written (the elements, the Mermaid diagram, whose the drawing is), and the scene is read again after
 * the waits (Mermaid, the fonts), then written once: the old drawing gone and the new one in, one undo step.
 */
async function draw(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const d = t().drawings;
  const caller = callerOf(nodeId);
  if (isRefusal(caller)) return caller;
  const { workspaceId } = caller;
  const title = clip(oneLine(text(args.title)), MAX_TITLE);
  if (args.mermaid !== undefined && args.mermaid !== null && typeof args.mermaid !== "string") return refused(d.mermaidNotText);
  const mermaid = text(args.mermaid);
  const given = args.elements !== undefined && args.elements !== null && args.elements !== "";
  if (given && mermaid) return refused(d.both);
  if (!given && !mermaid) return refused(d.nothing);
  const scene = sceneAccess(workspaceId);
  if (!scene) return refused(t().links.noCanvas);
  if (!onScene(scene.elements(), nodeId)) return refused(d.gone);
  const replacing = text(args.drawing);
  if (replacing) {
    const own = ownDrawing(scene.elements(), nodeId, replacing);
    if (isRefusal(own)) return own;
  }

  let skeletons: ExcalidrawElementSkeleton[];
  let links: LinkSpec[] = [];
  let dropped: string[] = [];
  // Before Mermaid lays the diagram out and the converter measures any text: both measure in the font loaded.
  await fontsReady();
  if (given) {
    const raw = listArg(args.elements);
    if (!raw) return refused(d.elementsNotList);
    const specs = elementSpecs(raw);
    if (typeof specs === "string") return refused(specs);
    skeletons = skeletonsOf(specs);
    links = specs.filter((spec): spec is LinkSpec => spec.type === "arrow" || spec.type === "line");
  } else {
    if (mermaid.length > MAX_MERMAID) return refused(d.mermaidTooLong(mermaid.length, MAX_MERMAID));
    const parsed = await mermaidSkeletons(mermaid);
    if (typeof parsed === "string") return refused(parsed);
    ({ skeletons, dropped } = parsed);
  }

  const drawingId = replacing || newDrawingId();
  let finished: ReturnType<typeof finishDrawing>;
  try {
    const converted = convertToExcalidrawElements([...(title ? [titleSkeleton(title)] : []), ...skeletons]);
    finished = finishDrawing(converted, { drawing: drawingId, drawnBy: nodeId, title, links });
  } catch (error) {
    return refused(d.failed(String(error)));
  }
  if (finished.elements.length === 0) return refused(d.nothing);

  // Read after the waits: the scene, the caller and its drawing may have changed meanwhile.
  const now = sceneAccess(workspaceId);
  if (!now) return refused(t().links.noCanvas);
  const elements = now.elements();
  if (!onScene(elements, nodeId)) return refused(d.gone);
  const box = boxOfElements(finished.elements);
  let rest: readonly ExcalidrawElement[] = elements;
  let at: { x: number; y: number } | null;
  let frameId: string | null = null;
  if (replacing) {
    const own = ownDrawing(elements, nodeId, replacing);
    if (isRefusal(own)) return own;
    // Where it stands now: the user may have moved it, into a group too, where it stays.
    const old = boxOfElements(own);
    at = { x: old.x, y: old.y };
    const frames = new Set(own.map((e) => e.frameId));
    const [only] = frames;
    frameId = frames.size === 1 && only && elements.some((e) => e.id === only && !e.isDeleted && e.type === "frame") ? only : null;
    rest = deleteSelection(elements, Object.fromEntries(own.map((e) => [e.id, true as const])));
  } else {
    // Out from under an occupied lane on the canvas on screen: it arrives without moving the view.
    at = drawingSpot(elements, box, nodeId, laneCovers(workspaceId));
  }
  if (!at) return refused(d.gone);
  const placed = movedBy(finished.elements, at.x - box.x, at.y - box.y);
  now.write([...rest, ...(frameId ? placed.map((e) => ({ ...e, frameId }) as ExcalidrawElement) : placed)]);
  const done = replacing ? d.redrawn(title, drawingId, finished.elements.length) : d.drawn(title, drawingId, finished.elements.length);
  const left = [...dropped, ...finished.dropped];
  return said([done, ...(left.length ? [d.dropped(left)] : [])].join("\n"));
}

/** erase_drawing: one of the caller's drawings gone, its labels with it, the user's arrows to it unbound. One undo step. */
function erase(nodeId: string, args: Record<string, unknown>): ToolResult {
  const d = t().drawings;
  const caller = callerOf(nodeId);
  if (isRefusal(caller)) return caller;
  const id = text(args.drawing);
  if (!id) return refused(d.whichDrawing);
  const scene = sceneAccess(caller.workspaceId);
  if (!scene) return refused(t().links.noCanvas);
  const elements = scene.elements();
  const own = ownDrawing(elements, nodeId, id);
  if (isRefusal(own)) return own;
  const title = drawingAbout(own)?.title ?? "";
  scene.write(deleteSelection(elements, Object.fromEntries(own.map((e) => [e.id, true as const]))));
  return said(d.erased(title, id, own.length));
}

/** What the user points at on the canvas on screen: the drawn selection, or the one a click into a terminal just cleared. */
function pointedAt(elements: readonly ExcalidrawElement[]): { ids: Set<string>; ago: number | null } | null {
  const live = new Set(elements.filter(isSketch).map((e) => e.id));
  const { drawnSelection, lastDrawnSelection } = canvasStore.getState();
  const now = drawnSelection.map((e) => e.id).filter((id) => live.has(id));
  if (now.length > 0) return { ids: new Set(now), ago: null };
  if (!lastDrawnSelection || Date.now() - lastDrawnSelection.at > RECENT_SELECTION_MS) return null;
  const before = lastDrawnSelection.ids.filter((id) => live.has(id));
  return before.length > 0 ? { ids: new Set(before), ago: Date.now() - lastDrawnSelection.at } : null;
}

/** One drawing as the answer lists it: its elements cut at `max`, with the count left out and how to read them. */
function listedDrawing(drawing: DrawingRead, max: number): Record<string, unknown> {
  if (drawing.elements.length <= max) return { ...drawing };
  return { ...drawing, elements: drawing.elements.slice(0, max), left: t().drawings.elementsLeft(drawing.elements.length - max, drawing.drawing) };
}

/**
 * read_drawings: the drawings of the caller's canvas, compact. By default those the user points at (`pointedAt`)
 * when its canvas is on screen, else all of them; `all` all of them anyway; `drawing` one alone (an agent drawing's
 * id, or any element's of a sketch), every element listed while the answer fits.
 */
function read(nodeId: string, args: Record<string, unknown>): ToolResult {
  const d = t().drawings;
  const caller = callerOf(nodeId);
  if (isRefusal(caller)) return caller;
  const scene = sceneAccess(caller.workspaceId);
  if (!scene) return refused(t().links.noCanvas);
  const elements = scene.elements();
  const nameOf = (id: string) => nodeNameOf(nodesStore.getState().nodes[id]);
  const wanted = text(args.drawing);
  const all = readDrawings(elements, { callerId: nodeId, nameOf });
  if (all.length === 0) return said(d.nothingDrawn);

  if (wanted) {
    // By its id, else the drawing that holds the element of that id.
    const holder = all.some((drawing) => drawing.drawing === wanted) ? wanted : readDrawings(elements, { callerId: nodeId, nameOf, only: new Set([wanted]) })[0]?.drawing;
    const one = all.find((drawing) => drawing.drawing === holder);
    if (!one) return refused(d.noDrawing(wanted));
    const body = fitted(one.elements.length, (shown) => lined(listedDrawing(one, shown)));
    return said(`${d.readOne(one.drawing)}\n${d.note}\n${body}`);
  }

  const pointed = args.all === true || args.all === "true" || !scene.shown ? null : pointedAt(elements);
  const drawings = pointed ? readDrawings(elements, { callerId: nodeId, nameOf, only: pointed.ids }) : all;
  const head = pointed ? d.readSelection(drawings.length, pointed.ago) : d.readAll(drawings.length);
  const build = (shown: number) => {
    const left = drawings.length - shown;
    const listed = drawings.slice(0, shown).map((drawing) => listedDrawing(drawing, LISTED_ELEMENTS));
    const more = left > 0 ? `\n${d.drawingsLeft(left, drawings.slice(shown).map((drawing) => drawing.drawing))}` : "";
    return `${head}\n${d.note}\n${lined(listed)}${more}`;
  };
  return said(fitted(drawings.length, build));
}

/** One call of the drawing tools, by name; null when `name` is none of them. */
export function drawTool(nodeId: string, name: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> | null {
  switch (name) {
    case "draw":
      return inTurn(() => draw(nodeId, args));
    case "read_drawings":
      return read(nodeId, args);
    case "erase_drawing":
      return inTurn(async () => erase(nodeId, args));
    default:
      return null;
  }
}
