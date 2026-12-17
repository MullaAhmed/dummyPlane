import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { NODE_GAP } from "@/agents/groupLayout";
import { removeNodes } from "@/agents/nodeRemoval";
import { sceneAccess, type SceneAccess } from "@/agents/sceneAccess";
import { clip } from "@/agents/taskSummary";
import { withWire } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement, nodeLink, NODE_SIZE } from "@/canvas/nodeElement";
import { signalWire } from "@/canvas/wireActivity";
import { messages } from "@/i18n";
import { editMessages } from "@/mcp/editMessages";
import { agentMessages } from "@/mcp/messages";
import { oneLine } from "@/mission/mission";
import type { OutputPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { activeKept } from "./fitHeight";
import { outputMessages } from "./messages";
import { OUTPUT_HEIGHT, OUTPUT_WIDTH, planSize, sizeAsked, sizedByHand, withOutputSize, type SizePlan } from "./size";
import { laneCovers } from "@/agents/laneCover";
import { linkGroupOptions } from "@/agents/agentLinks";
import { withItemPlaced } from "@/agents/agentWork";
import { signalEntrance } from "@/canvas/entranceSignal";

/**
 * show_output: an agent, or a Fleet, shows a result in an output node beside
 * its terminal (its own node, for a Fleet), wired to it, or updates an output of its workspace: its own, or another
 * agent's, which stays that agent's (`source`). An agent in a group shows it inside that group, whose frame grows to
 * hold it (@/agents/placeBeside); an agent in none gets a group made around it and its output (@/agents/agentWork).
 * The content is OpenUI Lang, checked before anything is drawn: an agent gets its
 * errors back in plain words and calls again. The user is told of each output shown or updated once, with an Undo
 * (`agentChanged`).
 *
 * A call without `output` updates the agent's latest output in place: an agent
 * that lost the id (after /clear, or in a loop) does not pile up new nodes.
 * `new: true` shows another one beside it.
 *
 * `width` and `height` size the node (`./size.ts`), as it is made or where it stands; left out, a new one has the width
 * every output has and follows its content's height, and one updated keeps the size it has.
 */

const MAX_TITLE = 80;

const t = () => messages(agentMessages).output;

const MAX_GIST = 120;

/** What a readability note says in a few words, for the person: its first clause (`The Text "…" runs 371 characters`), the advice left to the agent. */
function gistOf(note: string): string {
  const colon = note.indexOf(": ");
  return clip(oneLine(colon > 0 ? note.slice(0, colon) : note), MAX_GIST);
}

export interface ShowArgs {
  title?: unknown;
  ui?: unknown;
  /** The id or link of the output to update. */
  output?: unknown;
  /** true: show another output, never update the latest. */
  new?: unknown;
  /** The node's size, in pixels (`./size.ts`); a height of 0 follows the content. */
  width?: unknown;
  height?: unknown;
}

export interface ShowResult {
  text: string;
  error?: boolean;
  /** The output's node id, when shown. */
  id?: string;
}

const refuse = (text: string): ShowResult => ({ text, error: true });

/** What an output shows: the part of its payload an update changes. */
interface Shown {
  title: string;
  ui: string;
  updatedAt?: number;
}

const shownOf = (payload: OutputPayload): Shown => ({ title: payload.title, ui: payload.ui, updatedAt: payload.updatedAt });
const sameShown = (a: Shown, b: Shown) => a.title === b.title && a.ui === b.ui && a.updatedAt === b.updatedAt;

/** The output `id` while it stands live on `workspaceId`'s canvas, on screen or stored; undefined otherwise. */
function liveOutput(workspaceId: string, id: string) {
  const record = nodesStore.getState().nodes[id];
  const stands = sceneAccess(workspaceId)?.elements().some((e) => e.id === id && !e.isDeleted);
  return stands && record?.kind === "output" ? record.payload : undefined;
}

/** The node id an `output` argument names: a bare id or its dummyPlane link. */
export function outputIdOf(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  const link = /^dummyplane:\/\/output\/([\w-]+)$/.exec(text);
  return link ? link[1] : text;
}

/** Output `id` drawn at `size` on its canvas, still the active node when the user is working in it. */
function resize(scene: SceneAccess, workspaceId: string, id: string, size: { width: number; height: number }) {
  const elements = scene.elements();
  const next = withOutputSize(elements, id, size, laneCovers(workspaceId));
  if (next === elements) return;
  scene.write(next);
  const api = scene.shown ? canvasStore.getState().api : null;
  const appState = api && activeKept(api, next, id);
  if (appState) api.updateScene({ appState });
}

/** What the answer says of the size a call asked for: what the node has now, and a side that stays as the user set it. */
function sizeSaid(plan: SizePlan | null): string {
  if (!plan) return "";
  const kept = plan.kept.length ? ` ${t().sizeKept(plan.kept)}` : "";
  return ` ${t().sized(Math.round(plan.width), plan.marks.heightFixed || plan.kept.includes("height") ? Math.round(plan.height) : null)}${kept}`;
}

/** Calls run one at a time: two outputs of one turn would take the same free spot. */
let chain: Promise<unknown> = Promise.resolve();

export function showOutput(sourceId: string, args: ShowArgs): Promise<ShowResult> {
  const run = chain.then(() => showNow(sourceId, args));
  chain = run.catch(() => undefined);
  return run;
}

/**
 * The output `sourceId` showed or updated last, among those still on the
 * canvas (`elements`, its workspace's scene); null when none is. On a tie, the
 * one drawn first: a copy the user made of an output (`@/agents/terminals`)
 * keeps its payload, `updatedAt` included, and comes after it in the scene;
 * the agent goes on updating the one it showed, wired to it.
 */
export function latestOutputOf(sourceId: string, elements: readonly ExcalidrawElement[]): string | null {
  const nodes = nodesStore.getState().nodes;
  let latest: { id: string; at: number } | null = null;
  for (const element of elements) {
    if (element.isDeleted) continue;
    const record = nodes[element.id];
    if (record?.kind !== "output" || record.payload.source !== sourceId) continue;
    const at = record.payload.updatedAt ?? 0;
    if (!latest || at > latest.at) latest = { id: element.id, at };
  }
  return latest?.id ?? null;
}

async function showNow(sourceId: string, args: ShowArgs): Promise<ShowResult> {
  const ui = typeof args.ui === "string" ? args.ui : "";
  const title = clip(oneLine(typeof args.title === "string" ? args.title : ""), MAX_TITLE) || messages(agentMessages).output.untitled;
  // OpenUI's parser loads with the first output, not with the app. The title too: a heading that repeats it says twice what the header shows.
  // A program of the kit is stored with its mark, and an old one as written, with a warning (`@/openui/kit/accept`).
  const check = (await import("@/openui/kit/accept")).acceptProgram(ui, { title });
  if (check.errors.length) return refuse(t().invalid(check.errors));
  const asked = sizeAsked(args);
  if ("wrong" in asked) return refuse(t().sizeWrong(asked.wrong, OUTPUT_WIDTH, OUTPUT_HEIGHT));
  const sizes = asked.width !== undefined || asked.height !== undefined;
  const record = nodesStore.getState().nodes[sourceId];
  // A terminal or a Fleet: the Fleet has no terminal payload (`terminalOf`), yet it shows outputs beside its own node.
  if (record?.kind !== "terminal" && record?.kind !== "fleet") return refuse(t().gone);
  const workspaceId = record.workspaceId;
  const scene = sceneAccess(workspaceId);
  if (!scene) return refuse(t().noCanvas);
  const warnings = check.warnings.length ? ` ${t().warnings(check.warnings)}` : "";
  const payload: OutputPayload = { title, source: sourceId, ui: check.ui, updatedAt: Date.now() };
  const m = messages(editMessages);
  const actor = nodeNameOf(record) || m.someone;
  // The person is told too, in the notice of the change: an output that reads badly is theirs to look at, and only the agent could act on its answer.
  const reads = check.notes.length ? `. ${messages(outputMessages).readsBadly(actor, gistOf(check.notes[0]), check.notes.length - 1)}` : "";
  /**
   * `id`, an output of the workspace on the canvas (its own, or another agent's: its `source` stays), shows the new content
   * in place. The user is told once; the Undo puts the previous title and content back while the output still holds what
   * this call wrote, and leaves it as it is once changed again; the size it had too, but for a side the user dragged since.
   * Answers what became of the size it asked for.
   */
  const update = (id: string): string => {
    const was = liveOutput(workspaceId, id);
    const stood = scene.elements().find((e) => e.id === id && !e.isDeleted);
    if (!was || !stood) return "";
    const plan = sizes ? planSize(stood, was, asked) : null;
    const before = shownOf(was);
    const wrote = shownOf(payload);
    const owner = was.source !== sourceId ? nodeNameOf(nodesStore.getState().nodes[was.source]) || m.draw.anotherAgent : "";
    nodesStore.getState().update(id, { ...wrote, ...plan?.marks });
    if (plan) resize(scene, workspaceId, id, plan);
    signalWire(id, "toAgent", was.source || sourceId);
    agentChanged({
      agentId: sourceId,
      workspaceId,
      nodeId: id,
      text: m.change.outputUpdated(actor, title, owner) + reads,
      undo: (): UndoOutcome => {
        const now = liveOutput(workspaceId, id);
        if (!now) return { done: false, why: m.undo.outputGone(title) };
        if (!sameShown(shownOf(now), wrote)) return { done: false, why: m.undo.outputChangedSince(now.title) };
        const canvas = sceneAccess(workspaceId);
        const stands = canvas?.elements().find((e) => e.id === id && !e.isDeleted);
        nodesStore.getState().update(id, before);
        if (!plan || !canvas || !stands) return { done: true };
        // A side the user dragged since stays theirs; one the app set since, to fit the content, goes back with the rest.
        const byHand = sizedByHand(stands, now);
        nodesStore.getState().update(id, { ...(byHand.width ? {} : { autoWidth: was.autoWidth }), ...(byHand.height ? {} : { autoHeight: was.autoHeight, heightFixed: was.heightFixed }) });
        resize(canvas, workspaceId, id, { width: byHand.width ? stands.width : stood.width, height: byHand.height ? stands.height : stood.height });
        return { done: true };
      },
    });
    return sizeSaid(plan);
  };

  const wanted = outputIdOf(args.output);
  if (wanted) {
    const existing = nodesStore.getState().nodes[wanted];
    // Any output of the caller's own workspace, whoever showed it; one of another tab or project is out of reach.
    if (existing?.kind === "output" && existing.workspaceId !== workspaceId) return refuse(t().notYours(wanted));
    const element = scene.elements().find((e) => e.id === wanted);
    if (existing?.kind !== "output" || !element || element.isDeleted) return refuse(t().noSuchOutput(wanted));
    const size = update(wanted);
    return { text: t().updated(wanted, nodeLink("output", wanted)) + size + warnings, id: wanted };
  }

  // Without an id, the latest output it shows is updated, unless it asks for another one.
  const latest = args.new === true || args.new === "true" ? null : latestOutputOf(sourceId, scene.elements());
  if (latest) {
    const size = update(latest);
    return { text: t().updatedLatest(latest, nodeLink("output", latest)) + size + warnings, id: latest };
  }

  const source = scene.elements().find((e) => e.id === sourceId && !e.isDeleted);
  if (!source) return refuse(t().gone);
  const plan = planSize(NODE_SIZE.output, {}, asked);
  const { width, height } = plan;
  // Right of its agent, NODE_GAP apart, its top level with the terminal's; placeBeside then moves it under the agent's
  // earlier work, clear of any neighbour, and into its agent's group, made around them when it stands in none
  // (src/agents/agentWork.ts).
  const element = newElementWith(createNodeElement("output", { x: source.x + source.width + NODE_GAP + width / 2, y: source.y + height / 2 }), { width, height });
  // The node's row comes before its element: a scene save purges the rows of nodes it does not list.
  // It is made at its cell's height and follows its content from there (`./fitHeight.ts`), unless its agent gave it a height.
  await nodesStore.getState().create(element.id, {
    workspaceId,
    kind: "output",
    payload: { ...payload, autoWidth: width, autoHeight: height, ...(plan.marks.heightFixed ? { heightFixed: true } : {}) },
  });
  // Read after the wait: the scene may have changed meanwhile.
  const now = sceneAccess(workspaceId);
  if (!now) return refuse(t().noCanvas);
  const elements = now.elements();
  // Out from under an occupied lane on the canvas on screen: it arrives without moving the view.
  now.write(withWire(withItemPlaced(elements, element, sourceId, linkGroupOptions(workspaceId), laneCovers(workspaceId)), sourceId, element.id));
  signalWire(element.id, "toAgent", sourceId);
  // It comes in once (the go-ahead's entrance), so a node nobody was looking for is seen arriving.
  signalEntrance(element.id);
  const shown = shownOf(payload);
  agentChanged({
    agentId: sourceId,
    workspaceId,
    nodeId: element.id,
    text: m.change.outputShown(actor, title) + reads,
    // The output goes while it holds what this call showed (with its wire); changed since, it stays. Gone already: nothing to take back.
    undo: (): UndoOutcome => {
      const now = liveOutput(workspaceId, element.id);
      if (!now) return { done: true };
      if (!sameShown(shownOf(now), shown)) return { done: false, why: m.undo.outputChangedSince(now.title) };
      removeNodes(workspaceId, [element.id]);
      return { done: true };
    },
  });
  return { text: t().shown(element.id, nodeLink("output", element.id)) + (sizes ? sizeSaid(plan) : "") + warnings, id: element.id };
}
