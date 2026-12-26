import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, BinaryFiles, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import { familiesSettled, withWiresSettled } from "@/agents/families";
import { withGroupsFitted } from "@/agents/groupFit";
import { withGroupsApart } from "@/agents/groupRoom";
import { withNestsKept } from "@/agents/nests";
import { elbowWires } from "@/agents/wires";
import { loadWorkspace, saveFiles, saveScene, type StoredFile } from "@/ipc/db";
import { withoutSubagents } from "@/nodes/subagent/scene";
import { notesClearOfNodes, settleNotes } from "@/nodes/note/link";
import { forgetSaving, keepSaving } from "@/store/keepSaving";
import { nodesStore } from "@/store/nodes";
import { withFoldedDrawingsShown } from "./groups";
import { withHeavyDrawingsPlain } from "./heavyDrawings";
import { liveNodeIds, type SavedAppState } from "./sceneSync";

export interface LoadedScene {
  initialData: ExcalidrawInitialDataState;
  savedFileIds: string[];
}

// Scenes are read from SQLite once per session, then kept current here so that
// switching back to a workspace never waits on (or races with) a pending save.
const cache = new Map<string, LoadedScene>();
// A read in progress is shared: the canvas and the palette ask for the same scene at once.
const reading = new Map<string, Promise<LoadedScene>>();
// How many times each workspace was forgotten (deleted): a read under way meanwhile is of a workspace that is gone.
const forgotten = new Map<string, number>();

const listeners = new Set<() => void>();
/** Hears each change of a kept scene, the one on screen and the others (a note written on a canvas not shown). */
export function onScenesChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const changed = () => listeners.forEach((listener) => listener());

export function loadScene(workspaceId: string): Promise<LoadedScene> {
  const cached = cache.get(workspaceId);
  if (cached) return Promise.resolve(cached);
  const pending = reading.get(workspaceId);
  if (pending) return pending;
  const read = readScene(workspaceId).finally(() => {
    if (reading.get(workspaceId) === read) reading.delete(workspaceId);
  });
  reading.set(workspaceId, read);
  return read;
}

async function readScene(workspaceId: string): Promise<LoadedScene> {
  const times = forgotten.get(workspaceId) ?? 0;
  const data = await loadWorkspace(workspaceId);
  // Deleted while it was read: nothing of it comes back, neither its nodes nor its scene.
  if ((forgotten.get(workspaceId) ?? 0) !== times) return { initialData: { elements: [], appState: {}, files: {} }, savedFileIds: [] };
  nodesStore.getState().hydrate(workspaceId, data.nodes);
  const files: BinaryFiles = Object.fromEntries(
    data.files.map((f) => [
      f.id,
      { id: f.id, mimeType: f.mimeType, dataURL: f.dataUrl, created: f.created } as unknown as BinaryFileData,
    ]),
  );
  const scene: LoadedScene = {
    initialData: {
      // A subagent's node lives only as long as its session: a stored one has ended, so it goes first.
      // Then wires saved before they were elbowed are elbowed, between the ends that remain, before Excalidraw restores them;
      // and a family's group saved before its layout was what it is now comes out right at once (@/agents/families).
      elements: data.elementsJson ? familiesSettled(elbowWires(withoutSubagents(withHeavyDrawingsPlain(JSON.parse(data.elementsJson) as ExcalidrawElement[])))) : [],
      appState: data.appStateJson ? (JSON.parse(data.appStateJson) as SavedAppState) : {},
      files,
    },
    savedFileIds: data.files.map((f) => f.id),
  };
  // A scene remembered while the read ran is newer than this read.
  const current = cache.get(workspaceId);
  if (current) return current;
  cache.set(workspaceId, scene);
  changed();
  return scene;
}

/** Keeps the cached copy current with what is on screen. */
export function rememberScene(
  workspaceId: string,
  elements: readonly ExcalidrawElement[],
  appState: SavedAppState,
  files: BinaryFiles,
  savedFileIds: string[],
) {
  cache.set(workspaceId, { initialData: { elements, appState, files }, savedFileIds });
  changed();
}

/** The scene of a workspace as last known, deleted elements included; undefined if never read. */
export function cachedElements(workspaceId: string): readonly ExcalidrawElement[] | undefined {
  return cache.get(workspaceId)?.initialData.elements ?? undefined;
}

/** The pictures of a workspace as last known, as they are saved; none of one never read. */
export const cachedPictures = (workspaceId: string): StoredFile[] =>
  Object.values(cache.get(workspaceId)?.initialData.files ?? {}).map((f) => ({ id: f.id, mimeType: f.mimeType, dataUrl: f.dataURL, created: f.created }));

const savingKey = (workspaceId: string) => `scene:${workspaceId}`;

/**
 * Saves the scene of a workspace: the one way to, for the canvas on screen and for a write to a stored one alike. A save
 * that fails is tried again by itself until it lands, and only the last one given here is, whoever gave it: an older one
 * tried again would put the canvas back as it was, without the cards made meanwhile. Tried again later, it keeps the rows
 * of those cards: a save drops the rows of the nodes it does not name. A workspace forgotten meanwhile has nothing to save.
 */
export function keepScene(workspaceId: string, elementsJson: string, appStateJson: string, nodeIds: readonly string[]): Promise<void> {
  let again = false;
  return keepSaving(savingKey(workspaceId), () => {
    if (!cache.has(workspaceId)) return Promise.resolve();
    const { nodes, isClosed } = nodesStore.getState();
    const since = again ? Object.keys(nodes).filter((id) => nodes[id].workspaceId === workspaceId && !isClosed(id)) : [];
    again = true;
    return saveScene(workspaceId, elementsJson, appStateJson, [...new Set([...nodeIds, ...since])]);
  });
}

/**
 * Replaces the scene of a workspace that is not on screen, kept and saved as
 * the canvas would: the save purges the rows of nodes it does not list, so it
 * lists them all.
 */
export function editStoredScene(workspaceId: string, edited: readonly ExcalidrawElement[]) {
  const scene = cache.get(workspaceId);
  if (!scene) return;
  // A terminal moved or resized off screen takes its quick notes along: no canvas watches this scene (src/nodes/note).
  // A drawing a fold hid shows again once its group is no longer folded (./groups.ts); a nest fits its groups (./nests.ts).
  // A group a member left is laid out again and fits what remains, and one it came back to stands as it was (@/agents/groupFit).
  const before = scene.initialData.elements ?? edited;
  const fitted = withGroupsFitted(before, edited) ?? edited;
  const kept = withNestsKept(withFoldedDrawingsShown(notesClearOfNodes(settleNotes(fitted))));
  // No two groups stand on each other, what the write moved staying where it put it (@/agents/groupRoom; none is in
  // view), as the canvas's watch keeps them on screen. Frames are not fitted here (the watch's `withFramesHolding`): a
  // frame only grows, and a write's passing state (a team agent placed, then laid out beside its Manager) would grow it for good.
  const elements = withWiresSettled(withGroupsApart(before, kept, null) ?? kept);
  cache.set(workspaceId, { ...scene, initialData: { ...scene.initialData, elements } });
  changed();
  const live = elements.filter((e) => !e.isDeleted);
  // A node's row comes before its element: one on its way is not to purge.
  const closed = new Set(elements.filter((e) => e.isDeleted).map((e) => e.id));
  const onTheirWay = Object.entries(nodesStore.getState().nodes).flatMap(([id, node]) => (node.workspaceId === workspaceId && !closed.has(id) ? [id] : []));
  const nodeIds = [...new Set([...liveNodeIds(elements), ...onTheirWay])];
  void keepScene(workspaceId, JSON.stringify(live), JSON.stringify(scene.initialData.appState ?? {}), nodeIds);
}

/** The image saves under way for each workspace, and whether the last one failed: its images are then on no disk. */
const images = new Map<string, { going: Promise<unknown>; failed: boolean }>();

/** Saves new images of a workspace; rejects as the save does, and is remembered as failed until a later one lands. */
export function saveImages(workspaceId: string, files: StoredFile[]): Promise<void> {
  const save = saveFiles(workspaceId, files);
  const state = { going: Promise.allSettled([images.get(workspaceId)?.going, save]), failed: images.get(workspaceId)?.failed ?? false };
  images.set(workspaceId, state);
  const settled = (failed: boolean) => {
    const now = images.get(workspaceId);
    if (now) now.failed = failed;
  };
  save.then(
    () => settled(false),
    () => settled(true),
  );
  return save;
}

/** Whether every image of the workspace is saved, once the saves under way are over. */
export async function imagesSaved(workspaceId: string): Promise<boolean> {
  await images.get(workspaceId)?.going;
  return images.get(workspaceId)?.failed !== true;
}

export function forgetScene(workspaceId: string) {
  cache.delete(workspaceId);
  images.delete(workspaceId);
  // A read under way answers an empty scene (`readScene`): a canvas opened again meanwhile must read its own.
  reading.delete(workspaceId);
  forgetSaving(savingKey(workspaceId));
  forgotten.set(workspaceId, (forgotten.get(workspaceId) ?? 0) + 1);
}
