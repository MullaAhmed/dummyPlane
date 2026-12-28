import { toast } from "sonner";
import { sceneOf } from "@/agents/placement";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { fileDragStore, fileTakerIn, NO_FILE_DRAG, type FileTaker } from "@/lib/fileTaker";
import { addDrawings, readDropped } from "./addDrawings";
import { canvasStore, viewFrom } from "./canvasStore";
import { findAnyNodeAt } from "./hitTest";
import { NODE_ID_ATTRIBUTE } from "./liveControls";
import { canvasMessages } from "./messages";

/*
 * Where a file dragged over the window goes. On a chat, its card or its view, it is attached to the message; on any other
 * node, nowhere, and the node says so; on the bare canvas a picture is placed and a drawing's shapes are added. Outside
 * them all nothing happens: the browser would open the file in the app's place.
 *
 * Heard first, on the window: Excalidraw takes any drop that reaches its container, and loads a scene over the one there.
 * An inactive node lets the pointer through to the canvas, so the node is looked for under the point too.
 */

/** A chat outside the canvas (`@/chat/ChatView`). */
const CHAT_VIEW = "[data-chat-view]";
/** Files dragged come with a `dragover` each 50 to 350 ms: none for this long, and they are gone. */
const GONE_MS = 1000;

type Place = { on: "taker"; scope: Element; taker: FileTaker } | { on: "node"; scope: Element | null } | { on: "canvas" } | { on: "elsewhere" };
type Point = { x: number; y: number };

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") === true;

function placeOf(target: EventTarget | null, point: Point): Place {
  if (!(target instanceof Element)) return { on: "elsewhere" };
  let scope = target.closest(CHAT_VIEW);
  if (!scope) {
    const { api } = canvasStore.getState();
    if (!api || !target.closest(".excalidraw")) return { on: "elsewhere" };
    // The one on top there, whichever node the event is on.
    const at = sceneOf(point, viewFrom(api.getAppState()));
    const node = findAnyNodeAt(api.getSceneElements(), at.x, at.y);
    if (!node) return { on: "canvas" };
    scope = target.ownerDocument.querySelector(`.excalidraw [${NODE_ID_ATTRIBUTE}="${CSS.escape(node.id)}"]`);
  }
  const taker = scope && fileTakerIn(scope);
  return scope && taker ? { on: "taker", scope, taker } : { on: "node", scope };
}

const refusalOf = (place: Place): string | null => (place.on === "taker" ? place.taker.refuses : place.on === "node" ? messages(canvasMessages).drop.noFiles : null);

/** The files among what was dropped; a folder is none, though the browser lists it as one. */
function filesOf(data: DataTransfer): { files: File[]; folders: boolean } {
  const items = [...(data.items ?? [])].filter((item) => item.kind === "file");
  if (items.length === 0) return { files: [...data.files], folders: false };
  const files = items.filter((item) => !item.webkitGetAsEntry?.()?.isDirectory).map((item) => item.getAsFile());
  return { files: files.filter((file) => file !== null), folders: files.length < items.length };
}

/** Handed back to Excalidraw, once it is known to hold no scene. */
const cleared = new WeakSet<Event>();

function handToExcalidraw(target: Element, file: File, point: Point) {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(file);
  const event = new DragEvent("drop", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, dataTransfer });
  cleared.add(event);
  target.dispatchEvent(event);
}

/** A file on the bare canvas. Never a scene in the place of the one there. */
async function dropOnCanvas(target: Element, file: File, point: Point) {
  const t = messages(canvasMessages).drop;
  const { api } = canvasStore.getState();
  if (!api) return;
  try {
    const dropped = await readDropped(file);
    // Another canvas came meanwhile: it is not where the file was dropped.
    if (canvasStore.getState().api !== api) return;
    if (dropped.kind === "other") return void toastError(t.notAdded(file.name), { next: t.notAddedNext });
    if (dropped.kind !== "scene") return handToExcalidraw(target, dropped.file, point);
    const { added, leftOut } = await addDrawings(api, dropped, point);
    if (added === 0) toastError(t.notAdded(file.name), { next: t.noDrawings });
    else if (leftOut) toast.info(t.leftOut);
  } catch (error) {
    toastError(t.notAdded(file.name), { error });
  }
}

/** For the window's life. Returns what stops it. */
export function installFileDrop(win: Window = window): () => void {
  // WebView2 may report a drop at 0,0: the last dragover is where it was dropped (as `@/kanban/dropOnTerminal`).
  let last: Point | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const end = () => {
    clearTimeout(timer);
    last = null;
    if (fileDragStore.getState().scope) fileDragStore.setState(NO_FILE_DRAG);
  };
  const keep = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const onDragOver = (event: DragEvent) => {
    if (!carriesFiles(event)) return;
    last = { x: event.clientX, y: event.clientY };
    const place = placeOf(event.target, last);
    const refuses = refusalOf(place);
    const scope = "scope" in place ? place.scope : null;
    const shown = fileDragStore.getState();
    if (shown.scope !== scope || shown.refuses !== refuses) fileDragStore.setState({ scope, refuses });
    clearTimeout(timer);
    timer = setTimeout(end, GONE_MS);
    keep(event);
    if (event.dataTransfer) event.dataTransfer.dropEffect = refuses !== null || place.on === "elsewhere" ? "none" : "copy";
  };
  const onDrop = (event: DragEvent) => {
    if (cleared.has(event) || !carriesFiles(event) || !event.dataTransfer) return;
    keep(event);
    const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : (last ?? { x: 0, y: 0 });
    end();
    const place = placeOf(event.target, point);
    if (place.on === "elsewhere") return;
    const t = messages(canvasMessages).drop;
    const refuses = refusalOf(place);
    if (refuses !== null) return void toastError(refuses, place.on === "node" ? { next: t.noFilesNext } : {});
    // Now: what was dropped cannot be read once the event is over.
    const { files, folders } = filesOf(event.dataTransfer);
    if (folders) toastError(t.folder);
    if (files.length === 0) return;
    if (place.on === "taker") place.taker.take(files);
    else void dropOnCanvas(event.target as Element, files[0], point);
  };
  /** Out of the window, or over a frame, which hears them itself. */
  const onDragLeave = (event: DragEvent) => {
    if (event.relatedTarget === null || event.relatedTarget instanceof HTMLIFrameElement) end();
  };

  win.addEventListener("dragover", onDragOver, true);
  win.addEventListener("drop", onDrop, true);
  win.addEventListener("dragleave", onDragLeave, true);
  return () => {
    end();
    win.removeEventListener("dragover", onDragOver, true);
    win.removeEventListener("drop", onDrop, true);
    win.removeEventListener("dragleave", onDragLeave, true);
  };
}
