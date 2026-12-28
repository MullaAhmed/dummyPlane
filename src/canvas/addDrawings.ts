import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { sceneOf } from "@/agents/placement";
import { viewFrom } from "./canvasStore";
import { isDummyPlaneLink, nodeKindOf } from "./nodeElement";

/*
 * What a file dropped on the canvas holds is added to it. Excalidraw's own drop loads a scene in the place of the one
 * there, nodes included: it is never given a file that holds one (./fileDrop.ts).
 */

/** What a dropped file is: a scene (a drawing's own file, or a picture that carries it), an Excalidraw library, a picture, or none of these. */
export type Dropped = { kind: "scene"; elements: readonly ExcalidrawElement[]; files: BinaryFiles } | { kind: "library" | "picture"; file: File } | { kind: "other" };

const MAGIC: readonly [type: string, bytes: readonly number[]][] = [
  ["image/png", [137, 80, 78, 71, 13, 10, 26, 10]],
  ["image/jpeg", [255, 216, 255]],
  ["image/gif", [71, 73, 70, 56]],
];

/** The file with the type its bytes say: Excalidraw goes by them too, and a PNG named .jpg may carry a scene. */
async function typed(file: File): Promise<File> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const type = MAGIC.find(([, bytes]) => bytes.every((byte, i) => head[i] === byte))?.[0];
  return type && type !== file.type ? new File([file], file.name, { type }) : file;
}

export async function readDropped(dropped: File): Promise<Dropped> {
  const { loadSceneOrLibraryFromBlob } = await import("@excalidraw/excalidraw");
  const file = await typed(dropped);
  try {
    const read = await loadSceneOrLibraryFromBlob(file, null, null);
    if (!("elements" in read.data)) return { kind: "library", file };
    return { kind: "scene", elements: read.data.elements, files: read.data.files };
  } catch {
    // Read by nobody: a picture that carries no scene, or a file the canvas has no use for.
    return file.type.startsWith("image/") ? { kind: "picture", file } : { kind: "other" };
  }
}

/** The drawings among `elements`: no node (its agent, board or note is not in the file), nor what is tied to one, nor a group left empty. */
export function drawingsOf(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  const live = elements.filter((e) => !e.isDeleted);
  const nodes = new Set(live.filter((e) => nodeKindOf(e) !== null || (e.type === "embeddable" && isDummyPlaneLink(e.link ?? ""))).map((e) => e.id));
  const tied = (e: ExcalidrawElement) => "startBinding" in e && [e.startBinding, e.endBinding].some((end) => end && nodes.has(end.elementId));
  const kept = live.filter((e) => !nodes.has(e.id) && !tied(e));
  const isFrame = (e: ExcalidrawElement) => e.type === "frame" || e.type === "magicframe";
  return kept.filter((e) => !isFrame(e) || kept.some((child) => child.frameId === e.id));
}

/** Where an element names another, or itself. */
const NAMES = new Set(["id", "elementId", "containerId", "frameId"]);

/** `elements` as new ones, their middle at (x, y): the same file dropped twice gives two drawings. What dummyPlane notes on an element is not taken from a file. */
export function placedAt(elements: readonly ExcalidrawElement[], { x, y }: { x: number; y: number }): ExcalidrawElement[] {
  const ids = new Map<string, string>();
  const renamed = (id: string) => ids.get(id) ?? (ids.set(id, crypto.randomUUID()), ids.get(id)!);
  const left = Math.min(...elements.map((e) => e.x));
  const top = Math.min(...elements.map((e) => e.y));
  const right = Math.max(...elements.map((e) => e.x + e.width));
  const bottom = Math.max(...elements.map((e) => e.y + e.height));
  const dx = x - (left + right) / 2;
  const dy = y - (top + bottom) / 2;
  return elements.map((element) => {
    const copy = JSON.parse(JSON.stringify(element), (key, value: unknown) => (NAMES.has(key) && typeof value === "string" ? renamed(value) : value)) as ExcalidrawElement;
    return { ...copy, x: element.x + dx, y: element.y + dy, groupIds: element.groupIds.map(renamed), index: null, customData: undefined };
  });
}

/** Adds the drawings of a dropped scene at a point of the window, selected, as one step of the history. `leftOut`: it held nodes too. */
export async function addDrawings(api: ExcalidrawImperativeAPI, scene: Extract<Dropped, { kind: "scene" }>, client: { x: number; y: number }): Promise<{ added: number; leftOut: boolean }> {
  const { CaptureUpdateAction, restoreElements } = await import("@excalidraw/excalidraw");
  const drawings = drawingsOf(scene.elements);
  const leftOut = drawings.length < scene.elements.filter((e) => !e.isDeleted).length;
  if (drawings.length === 0) return { added: 0, leftOut };
  // Again without the nodes: what named one of them names nothing now.
  const added = restoreElements(placedAt(drawings, sceneOf(client, viewFrom(api.getAppState()))), null, { repairBindings: true });
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), ...added],
    appState: { selectedElementIds: Object.fromEntries(added.map((e) => [e.id, true as const])), selectedGroupIds: {} },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  // After them: a picture is drawn when its file comes.
  api.addFiles(Object.values(scene.files));
  return { added: added.length, leftOut };
}
