import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ShownApproval } from "@/chat/shown";
import type { Question } from "@/engine/requests";
import type { StoredFile } from "@/ipc/db";
import type { Cli } from "./actWire";
import type { SubagentEntry } from "@/nodes/subagent/store";
import type { AgentActivity } from "@/store/agentActivity";
import type { NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { Workspace } from "@/store/workspaces";

/*
 * What dummyPlane's window tells a browser that follows it, and what a browser may ask (docs/design/web-whole-app.md).
 * The window owns four kinds of document, each with a number that goes up with every change:
 * - `places`: the projects and their tabs;
 * - `nodes:<project>`: the records of the nodes of one project's canvases (boards, outputs, notes, fleets, agents);
 * - `agents:<project>`: where each of its agents stands, as the window says it: a chat's state and what the Decider has in
 *   hand are known there alone;
 * - `canvas:<workspace>`: the elements of one canvas, live ones only, and its pictures.
 * A browser names the ones it looks at, with the last number it has of each, and gets what it missed, or all of it anew.
 * It has nothing else to say: the types hold no way to change a document, and the window reads none (`src/leader/docs.ts`).
 * Rust carries these as they are, and reads nothing of them.
 */

export type Topic = "places" | `nodes:${string}` | `agents:${string}` | `canvas:${string}`;

/** The one question. The topics named replace those watched before; a number is the last one the browser has. */
export interface Ask {
  ask: "sync";
  /** The run of the window those numbers are of: another run's say nothing. */
  epoch: string | null;
  topics: Partial<Record<Topic, number | null>>;
}

/** A tab, without the window's own: an output's tab is one screen's. */
export type Tab = Pick<Workspace, "id" | "projectId" | "name" | "kind"> & { folder: string | null };
export interface Place {
  id: string;
  name: string;
  path: string;
  missing: boolean;
  tabs: Tab[];
  /** The agents installed on the PC, which can be started here (`./actWire`). */
  clis?: Cli[];
}

/** Where a node stands: an agent's process and what it does, or the sub-agent of a session that a node shows. */
export interface AgentNow {
  status?: TerminalStatus;
  /** As the person reads it: a decision asked, a wait the Decider answers. */
  activity?: AgentActivity;
  /** How many sub-agents its session runs itself. */
  subagents?: number;
  /** dummyPlane paused it: it goes on when it is told to. */
  paused?: true;
  /** The end of its chat, when it is one: its whole conversation is in the chats' own page. */
  chat?: ChatEnd;
  sub?: Omit<SubagentEntry, "elementId">;
}
export interface ChatEnd {
  said: { who: "person" | "agent" | "other"; name?: string; text: string }[];
  /** What it asks the person to allow. */
  wants?: string;
  /** What it and its sub-agents wait on the person for, as its card on the PC shows it: answered from here, but for the guard's. */
  asks?: { approvals: AskedApproval[]; questions: Question[]; secrets: number };
  error?: string;
}
/** `threadId`: whose answer it is, the chat's or a sub-agent's. */
export type AskedApproval = ShownApproval & { threadId: string };
export interface AgentsChange {
  put?: Record<string, AgentNow>;
  gone?: string[];
}

/** A change to a map of records: those put, whole or by field, and those gone. */
export interface NodesChange {
  put?: Record<string, NodeRecord>;
  /** The payload's fields that changed; `undefined` cannot travel, so the ones dropped are named. */
  fields?: Record<string, { set: Record<string, unknown>; drop?: string[] }>;
  gone?: string[];
}

export interface CanvasChange {
  put?: ExcalidrawElement[];
  gone?: string[];
  /** Every element's id in its order, when that changed otherwise than by what was put last or is gone. */
  order?: string[];
}

export interface Whole {
  places: Place[];
  nodes: Record<string, NodeRecord>;
  agents: Record<string, AgentNow>;
  canvas: ExcalidrawElement[];
}

export type Change = { places: Place[] } | { nodes: NodesChange } | { agents: AgentsChange } | { canvas: CanvasChange };

/** What the window says of a topic. */
export type Told =
  /** All of it, as of `seq`. */
  | { topic: Topic; epoch: string; seq: number; whole: Whole["places"] | Whole["nodes"] | Whole["agents"] | Whole["canvas"] }
  /** The changes that lead from `from` to `seq`. */
  | { topic: Topic; epoch: string; seq: number; from: number; changes: Change[] }
  /** A picture of a canvas: each on its own, after the elements that show it. */
  | { topic: Topic; epoch: string; picture: StoredFile }
  /** It cannot be read: a canvas closed since, a project that is gone. */
  | { topic: Topic; epoch: string; gone: true };

/** One message, or a piece of one too long to go as a whole. */
export type Said = Told | { piece: string; of: number; n: number; text: string };

/** The most characters one message holds. */
export const PIECE = 256 * 1024;

/** `told` as the messages it goes in. */
export function inPieces(told: Told, piece = PIECE): Said[] {
  const text = JSON.stringify(told);
  if (text.length <= piece) return [told];
  const id = crypto.randomUUID();
  const of = Math.ceil(text.length / piece);
  return Array.from({ length: of }, (_, n) => ({ piece: id, of, n, text: text.slice(n * piece, (n + 1) * piece) }));
}

/** Puts pieces together again; null while more are to come. They arrive in order: one out of place ends its message. */
export function createJoiner() {
  let under: { id: string; parts: string[] } | null = null;
  return {
    take(said: Said): Told | null {
      if (!("piece" in said)) return said;
      if (said.n === 0) under = { id: said.piece, parts: [] };
      if (!under || under.id !== said.piece || under.parts.length !== said.n) {
        under = null;
        return null;
      }
      under.parts.push(said.text);
      if (under.parts.length < said.of) return null;
      const text = under.parts.join("");
      under = null;
      return JSON.parse(text) as Told;
    },
    reset: () => void (under = null),
  };
}

export const nodesTopic = (projectId: string): Topic => `nodes:${projectId}`;
export const agentsTopic = (projectId: string): Topic => `agents:${projectId}`;
export const canvasTopic = (workspaceId: string): Topic => `canvas:${workspaceId}`;

/** A topic's kind and what it is of; null for text that names none. */
export function readTopic(topic: string): { kind: "places" } | { kind: "nodes" | "agents" | "canvas"; id: string } | null {
  if (topic === "places") return { kind: "places" };
  const found = /^(nodes|agents|canvas):([\w-]{1,80})$/.exec(topic);
  return found ? { kind: found[1] as "nodes" | "agents" | "canvas", id: found[2] } : null;
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What leads from where the agents stood to where they stand; null when nothing does. */
export function agentsChange(before: Readonly<Record<string, AgentNow>>, now: Readonly<Record<string, AgentNow>>): AgentsChange | null {
  const put = Object.fromEntries(Object.entries(now).filter(([id, one]) => !same(before[id], one)));
  const gone = Object.keys(before).filter((id) => !(id in now));
  if (Object.keys(put).length + gone.length === 0) return null;
  return { ...(Object.keys(put).length > 0 ? { put } : {}), ...(gone.length > 0 ? { gone } : {}) };
}

export function withAgentsChange(agents: Readonly<Record<string, AgentNow>>, change: AgentsChange): Record<string, AgentNow> {
  const next = { ...agents, ...change.put };
  for (const id of change.gone ?? []) delete next[id];
  return next;
}

/** What leads from `before` to `now`; null when nothing does. A record kept is the same object, as the store keeps it. */
export function nodesChange(before: Readonly<Record<string, NodeRecord>>, now: Readonly<Record<string, NodeRecord>>): NodesChange | null {
  const change: Required<NodesChange> = { put: {}, fields: {}, gone: Object.keys(before).filter((id) => !(id in now)) };
  for (const [id, record] of Object.entries(now)) {
    const was = before[id];
    if (was === record) continue;
    if (!was || was.kind !== record.kind || was.workspaceId !== record.workspaceId) {
      change.put[id] = record;
      continue;
    }
    const old = was.payload as unknown as Record<string, unknown>;
    const fresh = record.payload as unknown as Record<string, unknown>;
    const set = Object.fromEntries(Object.entries(fresh).filter(([key, value]) => value !== undefined && !same(old[key], value)));
    const drop = Object.keys(old).filter((key) => old[key] !== undefined && fresh[key] === undefined);
    if (Object.keys(set).length > 0 || drop.length > 0) change.fields[id] = { set, ...(drop.length > 0 ? { drop } : {}) };
  }
  const { put, fields, gone } = change;
  if (Object.keys(put).length + Object.keys(fields).length + gone.length === 0) return null;
  return { ...(Object.keys(put).length > 0 ? { put } : {}), ...(Object.keys(fields).length > 0 ? { fields } : {}), ...(gone.length > 0 ? { gone } : {}) };
}

/** `nodes` after `change`; the records it does not touch stay the same objects, so that what draws them is not drawn again. */
export function withNodesChange(nodes: Readonly<Record<string, NodeRecord>>, change: NodesChange): Record<string, NodeRecord> {
  const next: Record<string, NodeRecord> = { ...nodes, ...change.put };
  for (const [id, { set, drop }] of Object.entries(change.fields ?? {})) {
    const record = next[id];
    if (!record) continue;
    const payload = { ...(record.payload as unknown as Record<string, unknown>), ...set };
    for (const key of drop ?? []) delete payload[key];
    next[id] = { ...record, payload } as unknown as NodeRecord;
  }
  for (const id of change.gone ?? []) delete next[id];
  return next;
}

/** The elements that stand: one deleted is kept by the window for its undo, and is none for who only looks. */
export const liveOf = (elements: readonly ExcalidrawElement[]): ExcalidrawElement[] => elements.filter((e) => !e.isDeleted);

const stampOf = (e: ExcalidrawElement) => `${e.version}:${e.versionNonce}`;

/** The order `before` takes with `change`'s elements put (new ones last) and the gone ones out. */
function orderAfter(before: readonly string[], change: CanvasChange): string[] {
  const gone = new Set(change.gone);
  const known = new Set(before);
  return [...before.filter((id) => !gone.has(id)), ...(change.put ?? []).flatMap((e) => (known.has(e.id) ? [] : [e.id]))];
}

/** What leads from the live elements `before` to `now`; null when nothing does. An element's own version says that it changed. */
export function canvasChange(before: readonly ExcalidrawElement[], now: readonly ExcalidrawElement[]): CanvasChange | null {
  const was = new Map(before.map((e) => [e.id, stampOf(e)]));
  const is = new Set(now.map((e) => e.id));
  const put = now.filter((e) => was.get(e.id) !== stampOf(e));
  const gone = before.flatMap((e) => (is.has(e.id) ? [] : [e.id]));
  const change: CanvasChange = { ...(put.length > 0 ? { put } : {}), ...(gone.length > 0 ? { gone } : {}) };
  const order = now.map((e) => e.id);
  const expected = orderAfter(before.map((e) => e.id), change);
  if (order.length !== expected.length || order.some((id, i) => id !== expected[i])) change.order = order;
  return Object.keys(change).length > 0 ? change : null;
}

/** The live elements after `change`; those it does not touch stay the same objects. */
export function withCanvasChange(elements: readonly ExcalidrawElement[], change: CanvasChange): ExcalidrawElement[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const e of change.put ?? []) byId.set(e.id, e);
  const order = change.order ?? orderAfter(elements.map((e) => e.id), change);
  return order.flatMap((id) => byId.get(id) ?? []);
}
