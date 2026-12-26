/**
 * The window's side of the documents a browser follows (`@/follower/doc`): what each page looks at, a snapshot of it, then
 * its changes, at most every `EVERY_MS`. The window stays the only writer: a page's words are read here as the one question
 * (`readAsk`) and nothing else, so that no message of a page's changes a node, a canvas or a tab.
 *
 * A document is kept only while a page looks at it, and the changes that led to it for a while after each: a page back
 * from a cut gets what it missed. Its canvases may be of any project (`@/store/places`), shown in the window or not.
 */
import { agentsStore, loadedAgents } from "@/agents/agentsStore";
import { pausedStore } from "@/agents/broadcast";
import { knownNodes, canvasAgentsStore } from "@/agents/canvasAgents";
import { takesDefault } from "@/agents/defaultAgent";
import { sceneAccess } from "@/agents/sceneAccess";
import { cachedPictures, loadScene, onScenesChanged } from "@/canvas/sceneCache";
import { readEveryProject } from "@/engine/cardsAnywhere";
import { shownApproval } from "@/chat/useChatShown";
import { chatStore } from "@/engine/chatStore";
import { chatAsks, childStore } from "@/engine/together/asks";
import type { ChatMessage, ChatState } from "@/engine/reducer";
import { whoSent } from "@/engine/together/sender";
import { agentsChange, canvasChange, canvasTopic, inPieces, liveOf, nodesChange, readTopic, type AgentNow, type Ask, type CanvasChange, type ChatEnd, type Change, type Place, type Said, type Told, type Topic, type Whole } from "@/follower/doc";
import type { Cli } from "@/follower/actWire";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { StoredFile } from "@/ipc/db";
import { cutWhole } from "@/lib/cut";
import { atOwnSize } from "@/nodes/terminal/askRoom";
import { subagentNodesStore } from "@/nodes/subagent/store";
import { agentActivityStore, personActivities } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { nodesStore, sessionOf, type NodeRecord } from "@/store/nodes";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { textQuestionsStore } from "@/store/textQuestions";
import { holdProject, projectIdOf, workspacesOfProject } from "@/store/places";
import { projectsStore } from "@/store/projects";
import { isSessionTab, workspacesStore } from "@/store/workspaces";

/** How often a document that goes on changing is told: a card dragged on the PC moves ten times a second in a browser. */
export const EVERY_MS = 100;
/** How much of what changed is kept for a page that comes back, by document: past either, it gets a snapshot. */
const KEPT_CHANGES = 400;
const KEPT_CHARS = 1_000_000;
/** How long a document no page looks at is kept: a page back from a cut finds it, and the edits it made then can be judged. */
export const KEEP_MS = 60_000;
/** The most a page may look at: its project's nodes, a canvas, the places, and what it just left. */
const MOST_TOPICS = 8;

/** The number a document had when an element's place, and the rest of it, last changed, and the page that did it; null, anybody else. */
interface Touch {
  place: { seq: number; by: number | null };
  look: { seq: number; by: number | null };
}

interface Doc {
  topic: Topic;
  seq: number;
  /** Its first number: what changed before is not known. */
  born: number;
  /** Of a canvas, copies: Excalidraw changes an element in place. */
  now: Whole[keyof Whole];
  /** Of a canvas: every element changed or gone since it was born. */
  touched: Map<string, Touch>;
  /** The changes from `seq - log.length` on, each with its length. */
  log: { change: Change; chars: number }[];
  /** Its pictures, each with the number the document had when it was first told. */
  pictures: Map<string, number>;
}

export interface LeaderDeps {
  /** Says a message to a page. */
  say: (page: number, said: Said) => void;
  epoch?: string;
}

/** The question of a page, or null for anything else: a page can say nothing that changes something. */
export function readAsk(body: unknown): Ask | null {
  if (typeof body !== "object" || body === null) return null;
  const { ask, epoch, topics } = body as { ask?: unknown; epoch?: unknown; topics?: unknown };
  if (ask !== "sync" || typeof topics !== "object" || topics === null || Array.isArray(topics)) return null;
  const named = Object.entries(topics).filter(([topic, after]) => readTopic(topic) !== null && (after === null || Number.isSafeInteger(after)));
  if (named.length > MOST_TOPICS) return null;
  return { ask: "sync", epoch: typeof epoch === "string" ? epoch : null, topics: Object.fromEntries(named) as Ask["topics"] };
}

function placesNow(): Place[] {
  const { agents } = agentsStore.getState();
  const clis = agents.flatMap(({ id, available }) => (available && takesDefault(id) ? [id as Cli] : []));
  return projectsStore.getState().projects.map(({ id, name, path, missing }) => ({
    id,
    name,
    path,
    missing,
    ...(clis.length > 0 ? { clis } : {}),
    tabs: workspacesOfProject(id)
      .filter((w) => !isSessionTab(w))
      .map((w) => ({ id: w.id, projectId: w.projectId, name: w.name, kind: w.kind, folder: w.folder })),
  }));
}

/** By the window's own record, so that one unchanged stays the same. */
const told = new WeakMap<NodeRecord, NodeRecord>();

/** A record as a browser is told it: without the line a custom agent is started with, which may hold a key. */
function toldOf(record: NodeRecord): NodeRecord {
  const command = sessionOf(record)?.command;
  if (!command) return record;
  const known = told.get(record);
  if (known) return known;
  const without = (record.kind === "fleet" ? { ...record, payload: { ...record.payload, session: { ...record.payload.session, command: "" } } } : { ...record, payload: { ...record.payload, command: "" } }) as NodeRecord;
  told.set(record, without);
  return without;
}

/** The nodes of a project that stand: a closed one is in memory for the window's undo alone. */
function nodesNow(projectId: string): Record<string, NodeRecord> {
  const { isClosed } = nodesStore.getState();
  return Object.fromEntries(Object.entries(knownNodes()).flatMap(([id, record]) => (!isClosed(id) && projectIdOf(record.workspaceId) === projectId ? [[id, toldOf(record)]] : [])));
}

/** How much of a sub-agent's words a browser is told: what its node shows, not its whole session. */
const SUB_LINES = 40;

/** How much of a chat its card in a browser shows: its last words, not its conversation. */
const CHAT_MESSAGES = 3;
const CHAT_CHARS = 1_500;

function asksOf(nodeId: string): ChatEnd["asks"] {
  const { approvals, questions, secrets } = chatAsks(nodeId);
  if (approvals.length + questions.length + secrets.length === 0) return undefined;
  return { approvals: approvals.map((one) => ({ ...shownApproval(one), threadId: one.threadId })), questions, secrets: secrets.length };
}

function chatEnd(nodeId: string, chat: ChatState | undefined): ChatEnd | undefined {
  if (!chat) return undefined;
  const said = chat.entries.filter((entry): entry is ChatMessage => entry.kind === "message" && entry.text.trim() !== "").slice(-CHAT_MESSAGES);
  const wants = Object.values(chat.approvals).find((one) => one.status === "pending")?.prompt;
  const error = chat.errors[chat.errors.length - 1];
  const asks = asksOf(nodeId);
  if (said.length === 0 && !wants && !error && !asks) return undefined;
  return {
    said: said.map((message) => {
      if (message.role === "assistant") return { who: "agent", text: cutWhole(message.text, CHAT_CHARS) };
      const { sender, text } = whoSent(message);
      return sender ? { who: "other", name: ("name" in sender && sender.name) || "dummyPlane", text: cutWhole(sender.text, CHAT_CHARS) } : { who: "person", text: cutWhole(text, CHAT_CHARS) };
    }),
    ...(wants ? { wants: cutWhole(wants, CHAT_CHARS) } : {}),
    ...(asks ? { asks } : {}),
    ...(error ? { error: cutWhole(error, CHAT_CHARS) } : {}),
  };
}

/** Where the agents of a project stand, and the sub-agents its canvases show. */
function agentsNow(projectId: string): Record<string, AgentNow> {
  const nodes = nodesNow(projectId);
  const { activities: own } = agentActivityStore.getState();
  const shown = personActivities();
  const { statuses } = terminalStatusStore.getState();
  const { running } = subagentsStore.getState();
  const { chats } = chatStore.getState();
  const { pausedAt } = pausedStore.getState();
  const agents: Record<string, AgentNow> = {};
  for (const [id, { kind }] of Object.entries(nodes)) {
    if (kind !== "terminal" && kind !== "fleet") continue;
    // Blocked is its report's word, which its pill says by itself (`useActivity`).
    const activity = shown[id]?.decision === "blocked" ? own[id] : shown[id];
    const chat = chatEnd(id, chats[id]);
    const now: AgentNow = { ...(chat ? { chat } : {}), ...(statuses[id] ? { status: statuses[id] } : {}), ...(activity ? { activity } : {}), ...(running[id] ? { subagents: running[id] } : {}), ...(pausedAt[id] !== undefined ? { paused: true } : {}) };
    if (Object.keys(now).length > 0) agents[id] = now;
  }
  for (const { elementId, ...sub } of Object.values(subagentNodesStore.getState().agents)) {
    if (elementId && nodes[sub.nodeId]) agents[elementId] = { sub: { ...sub, lines: sub.lines.slice(-SUB_LINES) } };
  }
  return agents;
}

const NONE: ReadonlySet<string> = new Set();

/** Each element as a copy, the one of `before` while its version is the same: what is told is what it was then. */
function copied(elements: readonly ExcalidrawElement[], before: readonly ExcalidrawElement[] = []): ExcalidrawElement[] {
  const was = new Map(before.map((e) => [e.id, e]));
  return elements.map((e) => {
    const old = was.get(e.id);
    return old && old.version === e.version && old.versionNonce === e.versionNonce ? old : { ...e };
  });
}

/** Where an element stands, as one text; and all else of it that a person changes. */
const placeOf = (e: ExcalidrawElement) => JSON.stringify([e.x, e.y, e.width, e.height, e.frameId]);
const lookOf = ({ x: _x, y: _y, width: _w, height: _h, frameId: _f, version: _v, versionNonce: _n, updated: _u, index: _i, boundElements: _b, ...rest }: ExcalidrawElement) => JSON.stringify(rest);

export function createLeader({ say, epoch = crypto.randomUUID() }: LeaderDeps) {
  const docs = new Map<Topic, Doc>();
  const pages = new Map<number, Set<Topic>>();
  /** The last question of each page: an older one, whose canvas took long to read, no longer answers. */
  const asks = new Map<number, object>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sweeping: ReturnType<typeof setTimeout> | undefined;
  /** The last number of each document let go of: one made anew counts on from there, so that no number means two things. */
  const lastSeq = new Map<Topic, number>();

  const tell = (page: number, told: Told) => {
    for (const said of inPieces(told)) say(page, said);
  };
  const lookers = (topic: Topic) => [...pages].flatMap(([page, topics]) => (topics.has(topic) ? [page] : []));

  /** A topic as it is now; null when it names nothing that is there. Never read here: `prepare` did. */
  function read(topic: Topic): Whole[keyof Whole] | null {
    const of = readTopic(topic);
    if (!of) return null;
    if (of.kind === "places") return placesNow();
    if (of.kind === "nodes") return projectsStore.getState().projects.some((p) => p.id === of.id) ? nodesNow(of.id) : null;
    if (of.kind === "agents") return projectsStore.getState().projects.some((p) => p.id === of.id) ? agentsNow(of.id) : null;
    const elements = sceneAccess(of.id)?.elements();
    return elements && projectIdOf(of.id) ? copied(liveOf(atOwnSize(elements)), docs.get(topic)?.now as Whole["canvas"] | undefined) : null;
  }

  /** Reads what a topic needs from the database, where the window did not yet. */
  async function prepare(topic: Topic): Promise<void> {
    const of = readTopic(topic);
    if (!of) return;
    // Which agents can be started is said once they were looked for.
    if (of.kind === "places") void loadedAgents();
    if (of.kind !== "canvas") return readEveryProject();
    await readEveryProject();
    // An id of no tab of any project: nothing is read for it.
    const projectId = projectIdOf(of.id);
    if (!projectId) return;
    await holdProject(projectId);
    if (workspacesOfProject(projectId).some((w) => w.id === of.id && w.kind === "canvas")) await loadScene(of.id);
  }

  const changeOf = (topic: Topic, before: Whole[keyof Whole], now: Whole[keyof Whole]): Change | null => {
    if (topic === "places") return JSON.stringify(before) === JSON.stringify(now) ? null : { places: now as Whole["places"] };
    if (topic.startsWith("nodes:")) {
      const nodes = nodesChange(before as Whole["nodes"], now as Whole["nodes"]);
      return nodes && { nodes };
    }
    if (topic.startsWith("agents:")) {
      const agents = agentsChange(before as Whole["agents"], now as Whole["agents"]);
      return agents && { agents };
    }
    const canvas = canvasChange(before as Whole["canvas"], now as Whole["canvas"]);
    return canvas && { canvas };
  };

  /** Pictures that came since: to every page that looks, or to `only`, those it has not had since number `after`. */
  function showPictures(doc: Doc, only?: number, after = -1) {
    const of = readTopic(doc.topic);
    if (of?.kind !== "canvas") return;
    for (const picture of cachedPictures(of.id) as StoredFile[]) {
      const since = doc.pictures.get(picture.id);
      if (since === undefined) doc.pictures.set(picture.id, doc.seq);
      if (only !== undefined) {
        if ((since ?? doc.seq) >= after) tell(only, { topic: doc.topic, epoch, picture });
      } else if (since === undefined) for (const page of lookers(doc.topic)) tell(page, { topic: doc.topic, epoch, picture });
    }
  }

  /** Notes which elements `change` touches, and that page `by` did it to those in `named`. */
  function touch(doc: Doc, before: Whole["canvas"], { put = [], gone = [] }: CanvasChange, by: number | null, named: ReadonlySet<string>) {
    const was = new Map(before.map((e) => [e.id, e]));
    for (const e of put) {
      const old = was.get(e.id);
      const mark = { seq: doc.seq, by: named.has(e.id) ? by : null };
      const known = doc.touched.get(e.id) ?? { place: { seq: doc.born, by: null }, look: { seq: doc.born, by: null } };
      doc.touched.set(e.id, { place: !old || placeOf(old) !== placeOf(e) ? mark : known.place, look: !old || lookOf(old) !== lookOf(e) ? mark : known.look });
    }
    for (const id of gone) {
      const mark = { seq: doc.seq, by: named.has(id) ? by : null };
      doc.touched.set(id, { place: mark, look: mark });
    }
  }

  /** Tells what changed of `doc` since it was last told. `by`: the page that changed the elements in `named`. */
  function step(doc: Doc, by: number | null = null, named: ReadonlySet<string> = NONE) {
    const now = read(doc.topic);
    if (now === null) {
      drop(doc);
      for (const page of lookers(doc.topic)) tell(page, { topic: doc.topic, epoch, gone: true });
      return;
    }
    const before = doc.now;
    const change = changeOf(doc.topic, before, now);
    doc.now = now;
    if (change) {
      const from = doc.seq++;
      if ("canvas" in change) touch(doc, before as Whole["canvas"], change.canvas, by, named);
      doc.log.push({ change, chars: JSON.stringify(change).length });
      let chars = doc.log.reduce((sum, one) => sum + one.chars, 0);
      while (doc.log.length > KEPT_CHANGES || (chars > KEPT_CHARS && doc.log.length > 1)) chars -= doc.log.shift()!.chars;
      for (const page of lookers(doc.topic)) tell(page, { topic: doc.topic, epoch, seq: doc.seq, from, changes: [change] });
    }
    showPictures(doc);
  }

  const stepAll = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const doc of [...docs.values()]) step(doc);
  };
  const changed = () => {
    if (docs.size > 0) timer ??= setTimeout(stepAll, EVERY_MS);
  };

  function drop(doc: Doc) {
    lastSeq.set(doc.topic, doc.seq);
    docs.delete(doc.topic);
  }

  /** A document no page looks at is kept a while, then no more. */
  function sweep() {
    clearTimeout(sweeping);
    sweeping = undefined;
    if (![...docs.keys()].some((topic) => lookers(topic).length === 0)) return;
    sweeping = setTimeout(() => {
      for (const doc of [...docs.values()]) if (lookers(doc.topic).length === 0) drop(doc);
      if (docs.size === 0) {
        clearTimeout(timer);
        timer = undefined;
      }
    }, KEEP_MS);
  }

  async function sync(page: number, ask: Ask) {
    const mine = {};
    asks.set(page, mine);
    const topics = Object.entries(ask.topics) as [Topic, number | null][];
    // One left is told of no more at once; one asked for is told of once its state was.
    pages.set(page, new Set([...(pages.get(page) ?? [])].filter((topic) => topic in ask.topics)));
    await Promise.all(
      topics.map(async ([topic, after]) => {
        try {
          await prepare(topic);
        } catch (error) {
          console.warn(`${topic} could not be read for a browser`, error);
        }
        const looks = pages.get(page);
        if (asks.get(page) !== mine || !looks) return;
        let doc = docs.get(topic);
        if (doc) step(doc);
        else {
          const now = read(topic);
          const born = (lastSeq.get(topic) ?? 0) + 1;
          if (now !== null) docs.set(topic, (doc = { topic, seq: born, born, now, touched: new Map(), log: [], pictures: new Map() }));
        }
        doc = docs.get(topic);
        if (!doc) return tell(page, { topic, epoch, gone: true });
        looks.add(topic);
        const missed = ask.epoch === epoch && after !== null ? doc.seq - after : -1;
        if (missed >= 0 && missed <= doc.log.length) {
          tell(page, { topic, epoch, seq: doc.seq, from: after!, changes: doc.log.slice(doc.log.length - missed).map((one) => one.change) });
          showPictures(doc, page, after!);
        } else {
          tell(page, { topic, epoch, seq: doc.seq, whole: doc.now });
          showPictures(doc, page);
        }
      }),
    );
    if (asks.get(page) === mine) sweep();
  }

  return {
    /** What a page said. Anything but the question is dropped. */
    async heard(page: number, body: unknown): Promise<void> {
      const ask = readAsk(body);
      if (ask) await sync(page, ask);
      else console.warn("a browser said what a follower has no right to: nothing was done");
    },
    /** A page went: nothing is told to it any more. */
    left(page: number) {
      pages.delete(page);
      asks.delete(page);
      sweep();
    },
    changed,
    /**
     * Whether page `page` may change the canvas `canvasId` as it saw it at `seq`: null when nobody else changed the elements
     * named since, in the part it changes; else false. What the canvas holds by now is told first.
     */
    unchanged(page: number, canvasId: string, seq: number, ids: Iterable<string>, part: keyof Touch | "all"): boolean {
      const doc = docs.get(canvasTopic(canvasId));
      if (!doc) return false;
      step(doc);
      if (!docs.has(doc.topic) || seq < doc.born || seq > doc.seq) return false;
      const free = (mark: Touch["place"]) => mark.seq <= seq || mark.by === page;
      return [...ids].every((id) => {
        const touch = doc.touched.get(id);
        return !touch || ((part === "look" || free(touch.place)) && (part === "place" || free(touch.look)));
      });
    },
    /** Tells at once what page `page` had changed: the elements `named` of a canvas, or a node of a project. */
    tellNow(topic: Topic, page: number, named: Iterable<string> = []) {
      const doc = docs.get(topic);
      if (doc) step(doc, page, new Set(named));
    },
    /** Hears the window's stores. Returns the end of it. */
    listen(): () => void {
      const off = [
        nodesStore.subscribe(changed),
        canvasAgentsStore.subscribe(changed),
        agentsStore.subscribe(changed),
        ...[chatStore, childStore, pausedStore, terminalStatusStore, agentActivityStore, subagentsStore, subagentNodesStore, fleetDecisionsStore, deciderWaitsStore, textQuestionsStore].map((store) => (store.subscribe as (heard: () => void) => () => void)(changed)),
        projectsStore.subscribe((state, before) => state.projects !== before.projects && changed()),
        workspacesStore.subscribe((state, before) => (state.workspaces !== before.workspaces || state.held !== before.held) && changed()),
        onScenesChanged(changed),
      ];
      return () => {
        clearTimeout(timer);
        clearTimeout(sweeping);
        timer = undefined;
        for (const end of off) end();
      };
    },
  };
}

export type Leader = ReturnType<typeof createLeader>;
