/**
 * The follower's copy of what the window tells (`./doc`), put in the stores the interface reads. It only ever writes them
 * with `setState`: the stores' own actions save, and a follower saves nothing. Which documents it asks for follows the
 * page's address (`./route`); a gap, or a word of another run of the window, is mended by asking again.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createStore } from "zustand";
import type { StoredFile } from "@/ipc/db";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { canvasTopic, createJoiner, nodesTopic, readTopic, withCanvasChange, withNodesChange, type Ask, type Place, type Said, type Told, type Topic } from "./doc";
import type { Link } from "./link";

export interface CanvasCopy {
  elements: readonly ExcalidrawElement[];
  pictures: Readonly<Record<string, StoredFile>>;
}

export interface MirrorState {
  /** Null until the window told them. */
  places: readonly Place[] | null;
  /** The projects whose nodes are there. */
  nodesOf: readonly string[];
  canvases: Readonly<Record<string, CanvasCopy>>;
  /** The documents that are not there any more: a canvas closed, a project taken off the list. */
  gone: readonly Topic[];
}

const EMPTY: MirrorState = { places: null, nodesOf: [], canvases: {}, gone: [] };
export const createMirrorStore = () => createStore<MirrorState>()(() => EMPTY);
export const mirrorStore = createMirrorStore();

/** Where the copy goes: the page's stores. A test that has the window and its pages in one process gives each page its own. */
export interface MirrorInto {
  store: ReturnType<typeof createMirrorStore>;
  setNodes: (nodes: Record<string, NodeRecord>) => void;
}
const PAGE: MirrorInto = { store: mirrorStore, setNodes: (nodes) => nodesStore.setState({ nodes }) };

export function createMirror(link: Pick<Link, "ask" | "onDoc" | "onArrival">, { store: mirrorStore, setNodes: putNodes }: MirrorInto = PAGE) {
  const joiner = createJoiner();
  let epoch: string | null = null;
  /** The last number of each document looked at; null, none of it yet. */
  const seen = new Map<Topic, number | null>();
  /** The nodes of each project, as told: the store holds them all together. */
  const byProject = new Map<string, Record<string, NodeRecord>>();

  const ask = () => {
    if (seen.size === 0) return;
    const body: Ask = { ask: "sync", epoch, topics: Object.fromEntries(seen) };
    // Cut meanwhile: the arrival asks again, with the same numbers.
    link.ask(body);
  };

  const setNodes = () => putNodes(Object.assign({}, ...byProject.values()) as Record<string, NodeRecord>);

  function forget(topic: Topic) {
    seen.delete(topic);
    const of = readTopic(topic);
    if (of?.kind === "nodes") {
      byProject.delete(of.id);
      mirrorStore.setState((s) => ({ nodesOf: s.nodesOf.filter((id) => id !== of.id) }));
      setNodes();
    }
    if (of?.kind === "canvas") mirrorStore.setState((s) => ({ canvases: Object.fromEntries(Object.entries(s.canvases).filter(([id]) => id !== of.id)) }));
  }

  const setCanvas = (id: string, change: (copy: CanvasCopy) => CanvasCopy) =>
    mirrorStore.setState((s) => ({ canvases: { ...s.canvases, [id]: change(s.canvases[id] ?? { elements: [], pictures: {} }) } }));

  function whole(topic: Topic, value: unknown) {
    const of = readTopic(topic)!;
    if (of.kind === "places") return mirrorStore.setState({ places: value as Place[] });
    if (of.kind === "nodes") {
      byProject.set(of.id, value as Record<string, NodeRecord>);
      setNodes();
      return mirrorStore.setState((s) => ({ nodesOf: s.nodesOf.includes(of.id) ? s.nodesOf : [...s.nodesOf, of.id] }));
    }
    setCanvas(of.id, ({ pictures }) => ({ elements: value as ExcalidrawElement[], pictures }));
  }

  function take(told: Told) {
    const { topic } = told;
    const of = readTopic(topic);
    // Left meanwhile: a word still on its way about it is none of this page's.
    if (!of || !seen.has(topic)) return;
    const again = epoch !== null && told.epoch !== epoch;
    epoch = told.epoch;
    if (again) {
      // The window started again: what was counted before says nothing now.
      for (const one of seen.keys()) seen.set(one, null);
      if ("whole" in told) land(told);
      return ask();
    }
    land(told);
  }

  function land(told: Told) {
    const { topic } = told;
    const of = readTopic(topic)!;
    if ("gone" in told) {
      seen.set(topic, null);
      return mirrorStore.setState((s) => ({ gone: s.gone.includes(topic) ? s.gone : [...s.gone, topic] }));
    }
    if ("picture" in told) {
      if (of.kind === "canvas") setCanvas(of.id, ({ elements, pictures }) => ({ elements, pictures: { ...pictures, [told.picture.id]: told.picture } }));
      return;
    }
    mirrorStore.setState((s) => (s.gone.includes(topic) ? { gone: s.gone.filter((one) => one !== topic) } : s));
    if ("whole" in told) {
      seen.set(topic, told.seq);
      return whole(topic, told.whole);
    }
    const at = seen.get(topic) ?? null;
    // Told already: a change that crossed the snapshot asked for.
    if (at !== null && told.seq <= at) return;
    if (at === null || told.from !== at) return ask();
    seen.set(topic, told.seq);
    for (const change of told.changes) {
      if ("places" in change) mirrorStore.setState({ places: change.places });
      else if ("nodes" in change && of.kind === "nodes") byProject.set(of.id, withNodesChange(byProject.get(of.id) ?? {}, change.nodes));
      else if ("canvas" in change && of.kind === "canvas") setCanvas(of.id, ({ elements, pictures }) => ({ elements: withCanvasChange(elements, change.canvas), pictures }));
    }
    if (of.kind === "nodes") setNodes();
  }

  return {
    /** What the page looks at now: `projectId`'s nodes and the canvas `workspaceId`, and always the places. */
    look(projectId: string | null, workspaceId: string | null) {
      const wanted: Topic[] = ["places", ...(projectId ? [nodesTopic(projectId)] : []), ...(workspaceId ? [canvasTopic(workspaceId)] : [])];
      const same = wanted.length === seen.size && wanted.every((topic) => seen.has(topic));
      if (same) return;
      for (const topic of [...seen.keys()]) if (!wanted.includes(topic)) forget(topic);
      for (const topic of wanted) if (!seen.has(topic)) seen.set(topic, null);
      mirrorStore.setState((s) => ({ gone: s.gone.filter((topic) => wanted.includes(topic)) }));
      ask();
    },
    start() {
      const off = [
        link.onDoc((body) => {
          const told = joiner.take(body as Said);
          if (told) take(told);
        }),
        link.onArrival(() => {
          joiner.reset();
          ask();
        }),
      ];
      return () => {
        for (const end of off) end();
        mirrorStore.setState(EMPTY, true);
      };
    },
  };
}

export type Mirror = ReturnType<typeof createMirror>;
