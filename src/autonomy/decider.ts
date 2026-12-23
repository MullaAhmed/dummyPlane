import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { toast } from "sonner";
import { logInfo } from "@/app/log";
import { missionGroups } from "@/agents/agentLinks";
import { quietly } from "@/agents/arrivals";
import { isClosedNode } from "@/agents/closedNode";
import { dialogOnScreen, holdFor } from "@/agents/dialogs";
import { wakeFinished } from "@/agents/finishedStop";
import { NODE_GAP } from "@/agents/groupLayout";
import { withMemberJoined, withMemberLeft } from "@/agents/groups";
import { remoteBusy } from "@/agents/remoteControl";
import { sceneAccess } from "@/agents/sceneAccess";
import { markLaunching } from "@/agents/spawnFamily";
import { pulseWire } from "@/agents/talkWires";
import { addTerminal } from "@/agents/terminals";
import { withDeciderWires } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { keptActive } from "@/canvas/keptActive";
import { messages } from "@/i18n";
import { ptyWrite } from "@/ipc/pty";
import { ptySendLine } from "@/agents/appLine";
import { deciderMessages } from "@/mcp/deciderMessages";
import { TYPING_PAUSE_MS } from "@/mission/events";
import { claudeUp, whenReady } from "@/mission/ready";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { sendChatLine } from "@/engine/chatSession";
import { asChat } from "@/engine/launchChat";
import { newTerminalPayload, relaunchMode } from "@/nodes/terminal/launch";
import { freshText, quietFor, typedAgo } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { isDeciderChat } from "./deciderChat";
import { agentGroupsOf, deciderHomeOf, withDeciderHomed, withPutByHand } from "./deciderHome";
import { autonomyMessages } from "./messages";
import { deciderWiring, isAutonomousRecord, isDeciderRecord } from "./roles";

/**
 * The Decider: one Claude agent per workspace that answers for the user the waits of the workspace's autonomous
 * agents (`./dispatch` hands them over, `@/mcp/deciderTools` are its tools). Opened beside the first autonomous agent
 * that needs it, then reused; a node like any agent, which the user may rename, watch, type into or close, recognised
 * by its payload's mark. It runs on the smartest model at its highest effort. It never waits on the user for a tool of
 * its own: what Claude would ask it about is refused at once, so it edits nothing; it reads its project and worktrees. A
 * new one is a chat of the engine (its kit's role Decider, `./deciderChat` refusing what would still ask); one opened
 * before as a terminal goes on as one (`--permission-mode dontAsk`, in Rust's launch). A dotted wire joins it to each autonomous agent it
 * answers for (`syncDeciderWires`), and lights when a wait goes to it or its answer goes back: no agent link, so
 * neither end may message the other over it. It stands in the group of the agents it answers for (`homeDecider`,
 * `./deciderHome`), never one of its workers.
 */

/** The smartest model, written here rather than read from the level router: the Decider does not follow its levels. */
export const DECIDER_MODEL = { id: "claude-fable-5-2", label: "Fable 5.2" } as const;
/** Claude's highest effort (`claude --effort`). */
export const DECIDER_EFFORT = "max" as const;

/** Characters that are no text. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** How often lines held for a busy Decider (a dialog of its own, the user typing in it) look at it again. */
export const RETRY_MS = 2000;

const nodes = () => nodesStore.getState().nodes;

/** Whether `nodeId` is a Decider. */
export const isDecider = (nodeId: string): boolean => isDeciderRecord(nodes()[nodeId]);

/**
 * Whether `nodeId` is an autonomous agent: switched on in its Edit tab, an agent's CLI (no plain shell nor command),
 * neither a Decider nor a mission's Manager, which its Fleet answers for.
 */
export const isAutonomous = (nodeId: string): boolean => isAutonomousRecord(nodes()[nodeId]);

/**
 * Draws the wires of `workspaceId`'s Decider as its nodes stand: one to each autonomous agent of its canvas, none left
 * to an agent switched off or from a Decider closed. On screen or stored; outside the user's undo history, as a
 * message's wire is. Nothing when its scene was never read: the canvas's wire upkeep draws them once it is shown.
 */
export function syncDeciderWires(workspaceId: string) {
  const scene = sceneAccess(workspaceId);
  if (!scene) return;
  const elements = scene.elements();
  const { deciderId, agentIds } = deciderWiring(elements, nodes());
  const next = withDeciderWires(elements, deciderId, agentIds);
  if (next === elements) return;
  if (scene.shown) canvasStore.getState().api?.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
  else scene.write(next);
}

/**
 * Moves the Decider of `workspaceId` into the group of the autonomous agents it answers for (`./deciderHome`), outside
 * the user's undo history as its wires are. Called when what it answers for changes, when those agents' groups do
 * (`createDeciderHomeWatch`) and when it opens: one the user put in or out of a group by hand stays there.
 */
export function homeDecider(workspaceId: string) {
  const scene = sceneAccess(workspaceId);
  if (!scene) return;
  const elements = scene.elements();
  const { deciderId } = deciderWiring(elements, nodes());
  if (!deciderId) return;
  const next = withDeciderHomed(elements, nodes(), deciderId, { missionGroups: missionGroups(nodes()) }, { joined: withMemberJoined, left: withMemberLeft });
  if (next === elements) return;
  if (scene.shown) {
    const api = canvasStore.getState().api;
    api?.updateScene({ elements: next, ...keptActive(api.getAppState?.(), next), captureUpdate: CaptureUpdateAction.NEVER });
  } else scene.write(next);
}

/** Each workspace's autonomous agents' groups (`agentGroupsOf`) as the canvas's watch last placed its Decider by them. */
const placedBy = new Map<string, string>();

type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "selectedElementIds" | "isResizing" | "isRotating" | "newElement" | "editingFrame">;
const busy = (g: Gesture) => Boolean(g.selectedElementsAreBeingDragged || g.isResizing || g.isRotating || g.newElement || g.editingFrame);

/**
 * Watches the scene of `workspaceId` on screen, from its onChange, for what `homeDecider`'s callers do not hear: an
 * autonomous agent that got or changed its group (a board opened, the user grouped nodes, an agent dragged across),
 * and the user's own drag of the Decider into a group or out of one, which is theirs to keep (`withPutByHand`). Both
 * read between gestures, a frame later, after the group watch settled what the drag says (`@/agents/groupItemsWatch`,
 * which fits the frames too).
 */
export function createDeciderHomeWatch(workspaceId: string) {
  /** The frame the Decider stood in as the user's drag of it began; undefined while they drag it not. */
  let from: string | null | undefined;
  let frame: number | null = null;
  let lastVersion = -1;

  const apply = () => {
    frame = null;
    const api = canvasStore.getState().api;
    if (!api || busy(api.getAppState())) {
      lastVersion = -1;
      return;
    }
    let elements = api.getSceneElementsIncludingDeleted();
    const { deciderId } = deciderWiring(elements, nodes());
    const decider = elements.find((e) => e.id === deciderId);
    const began = from;
    from = undefined;
    if (!decider) return;
    if (began !== undefined && (decider.frameId ?? null) !== began) {
      elements = elements.map((e) => (e === decider ? newElementWith(e, { customData: withPutByHand(e) }) : e));
      api.updateScene({ elements: [...elements], ...keptActive(api.getAppState(), elements), captureUpdate: CaptureUpdateAction.NEVER });
    }
    const groups = agentGroupsOf(elements, nodes());
    if (placedBy.get(workspaceId) === groups) return;
    placedBy.set(workspaceId, groups);
    homeDecider(workspaceId);
  };

  return (elements: readonly ExcalidrawElement[], appState: Gesture, version: number) => {
    if (busy(appState)) {
      lastVersion = -1;
      if (from !== undefined || !appState.selectedElementsAreBeingDragged) return;
      const held = elements.find((e) => !e.isDeleted && appState.selectedElementIds[e.id] && isDecider(e.id));
      // Its frame dragged with it is the group moving, not the Decider put somewhere.
      if (held && !(held.frameId && appState.selectedElementIds[held.frameId])) from = held.frameId ?? null;
      return;
    }
    if (version === lastVersion) return;
    lastVersion = version;
    frame ??= requestAnimationFrame(apply);
  };
}

/** What a workspace's Decider wires follow, as one line per workspace: its Deciders and its autonomous agents. */
function wiringKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const [id, record] of Object.entries(nodes())) {
    const decider = isDeciderRecord(record);
    if (!decider && !isAutonomousRecord(record)) continue;
    keys.set(record.workspaceId, `${keys.get(record.workspaceId) ?? ""} ${id}:${decider ? "d" : "a"}`);
  }
  return keys;
}

/**
 * Keeps the Decider's wires as the nodes say, in every workspace: drawn at once when an agent is switched to Autonomous
 * or a Decider opens, gone when it is switched off. A closed end is the canvas's: its wire upkeep takes the wire away
 * with it, and brings it back with Ctrl+Z.
 */
export function installDeciderWires(): () => void {
  let last = wiringKeys();
  for (const workspaceId of last.keys()) syncDeciderWires(workspaceId);
  return nodesStore.subscribe((state, previous) => {
    if (state.nodes === previous.nodes) return;
    const now = wiringKeys();
    for (const workspaceId of new Set([...last.keys(), ...now.keys()])) {
      if (last.get(workspaceId) === now.get(workspaceId)) continue;
      // What it answers for changed: it goes to their group first, then its wires run from where it stands.
      homeDecider(workspaceId);
      syncDeciderWires(workspaceId);
    }
    last = now;
  });
}

/**
 * The Decider of `workspaceId` on its canvas, if one is: a closed one waits for Ctrl+Z, and is none. With its scene read,
 * the one its wires run from (`deciderWiring`), should two stand there (one closed, another opened, the first brought back).
 */
export function deciderOf(workspaceId: string): string | null {
  const scene = sceneAccess(workspaceId);
  const wired = scene ? deciderWiring(scene.elements(), nodes()).deciderId : null;
  if (wired && !isClosedNode(wired)) return wired;
  for (const [id, record] of Object.entries(nodes())) {
    if (record.workspaceId === workspaceId && terminalOf(record)?.decider && !isClosedNode(id)) return id;
  }
  return null;
}

/** The autonomous agents a Decider answers for: those of its workspace on the canvas. */
export function autonomousOf(deciderId: string): { nodeId: string; name: string }[] {
  const workspaceId = nodes()[deciderId]?.workspaceId;
  if (!workspaceId || !isDecider(deciderId)) return [];
  return Object.entries(nodes())
    .filter(([id, record]) => record.workspaceId === workspaceId && isAutonomous(id) && !isClosedNode(id))
    .map(([id, record]) => ({ nodeId: id, name: nodeNameOf(record) || "An agent" }));
}

/** A line for the Decider, and whether the wait it hands over still stands: one that ended (the user answered) is dropped. */
interface Handed {
  line: string;
  stands: () => boolean;
  /** The agent it is about: the first one of a workspace with no Decider yet opens it beside itself. */
  agentId: string;
  /** Hands the wait back to the user, when the Decider cannot have it or did not answer it (`@/autonomy/dispatch`). */
  back: () => void;
}

/** A line typed into a Decider, and when: its wait goes back to the user if the Decider's turn ends with it standing. */
interface Delivered extends Handed {
  at: number;
}

/** The lines waiting for each workspace's Decider. */
const queues = new Map<string, Handed[]>();
/** Each workspace's Decider being opened or started again: one at a time, the waits of the meanwhile wait for it. */
const opening = new Map<string, Promise<string | null>>();
/** Deciders whose session is starting: a line typed now could land in their shell. */
const starting = new Set<string>();
/** Workspaces with a look at their held lines programmed. */
const retrying = new Set<string>();
/** The lines typed into each Decider whose wait still stood then, by Decider. */
const delivered = new Map<string, Delivered[]>();
/**
 * The Deciders placed in their agents' group since the app started (`homeDecider`): one on a canvas saved before it
 * stood in groups goes there at its first line, then only when what it answers for changes.
 */
const homed = new Set<string>();
/** Each Decider's rest to be confirmed (`DECLINE_SETTLE_MS`), by Decider. */
const settling = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * How long a Decider must rest, and a line it got be there, before the waits it did not answer go back to the user:
 * Claude rests a moment between two lines it queued, and a line just typed is not taken up at once.
 */
export const DECLINE_SETTLE_MS = 5000;

/**
 * Whether a line typed now reaches the Decider's Claude: it runs, is not starting, has not exited to its shell, and
 * its prompt box is on screen. Never on its word alone: the line carries an agent's untrusted text.
 */
function takesLines(id: string): boolean {
  // The engine starts a chat's Claude again for the line it is sent.
  if (isDeciderChat(id)) return !starting.has(id);
  const activity = agentActivityStore.getState().activities[id];
  return isRunning(id) && !starting.has(id) && !activity?.left && claudeUp(freshText(id, 50));
}

/** The Decider's first task, typed once its session opens. */
async function brief(id: string) {
  const text = messages(deciderMessages).brief(DECIDER_MODEL.label);
  if (isDeciderChat(id)) await sendChatLine(id, text, { by: "agent" });
  else await ptySendLine(id, text);
}

/** Waits for the Decider's prompt, as a sub-agent's delivery does (`@/agents/spawn`); a question only the user answers holds it meanwhile. */
function ready(id: string): Promise<boolean> {
  // A chat has no prompt to wait for: its first line launches it.
  if (isDeciderChat(id)) return Promise.resolve(true);
  return whenReady(
    {
      running: () => isRunning(id),
      quietMs: () => quietFor(id),
      screen: () => freshText(id, 50),
      press: (keys) => ptyWrite(id, keys),
      agent: "claude",
      waitLonger: () => isRunning(id),
      held: holdFor(id),
    },
    undefined,
    // It opens in the folder of an agent already at work there, trusted then: a trust question is the user's.
    false,
  );
}

/** Opens the Decider of `workspaceId` beside `besideId`, in its folder: its id once its brief is typed, else null. */
async function open(workspaceId: string, besideId: string): Promise<string | null> {
  const agent = terminalOf(nodes()[besideId]);
  if (!agent) return null;
  const t = messages(autonomyMessages).decider;
  const terminal = newTerminalPayload({ title: t.title, cwd: agent.cwd, agent: "claude", command: "", shell: agent.shell, accountId: agent.accountId }, t.name);
  terminal.model = DECIDER_MODEL.id;
  terminal.effort = DECIDER_EFFORT;
  terminal.permission = "ask";
  terminal.decider = true;
  // A chat that asks, on the account of the agent it is opened beside: what its kit leaves to ask is refused at once
  // (`./deciderChat`), never run unasked.
  const made = asChat(terminal, DECIDER_MODEL.id);
  const payload = { ...made, engine: { ...made.engine!, mode: "asks" as const } };
  // In the group of the agents it answers for (`./deciderHome`), in its first free cell; in none, right of the agent
  // that needed it, NODE_GAP apart, the placement then moving it clear of any neighbour.
  const elements = sceneAccess(workspaceId)?.elements() ?? [];
  const element = elements.find((e) => e.id === besideId && !e.isDeleted);
  const home = deciderHomeOf(elements, nodes(), null, { besideId, missionGroups: missionGroups(nodes()) });
  const center = element ? { x: element.x + element.width * 1.5 + NODE_GAP, y: element.y + element.height / 2 } : { x: 0, y: 0 };
  // It arrives on its own: the user may be typing elsewhere, so the view and the keyboard stay where they are.
  const id = await addTerminal(workspaceId, payload, center, home, quietly("decider"));
  if (!id) return null;
  // Joined at once to the agents it answers for, while it starts.
  syncDeciderWires(workspaceId);
  starting.add(id);
  markLaunching(id, true);
  try {
    if (!(await ready(id))) return null;
    await brief(id);
    logInfo(`autonomy: Decider ${id} opened in ${workspaceId}`);
    return id;
  } finally {
    starting.delete(id);
    markLaunching(id, false);
  }
}

/**
 * Starts a Decider that does not take lines again: stopped, exited to its shell, or still starting. A conversation it
 * takes up again holds its brief already; one started anew is briefed again.
 */
async function startAgain(id: string): Promise<string | null> {
  const payload = terminalOf(nodes()[id]);
  if (!payload) return null;
  // The engine resumes a chat on the next line: nothing to start, and its conversation holds its brief.
  if (isDeciderChat(id)) return id;
  const anew = !isRunning(id) && relaunchMode(payload) === "new";
  starting.add(id);
  try {
    if (!(await wakeFinished(id))) return null;
    if (anew) await brief(id);
    return id;
  } finally {
    starting.delete(id);
  }
}

/** The Decider of `workspaceId`, ready for a line: the one on its canvas, started again if needed, else a new one. */
export function ensureDecider(workspaceId: string, besideId: string): Promise<string | null> {
  // One opening or started again is waited for: until its brief is sent, it takes no line.
  const under = opening.get(workspaceId);
  if (under) return under;
  const existing = deciderOf(workspaceId);
  if (existing && takesLines(existing)) return Promise.resolve(existing);
  const made = (existing ? startAgain(existing) : open(workspaceId, besideId))
    .catch((error: unknown) => {
      console.warn("Decider not opened", error);
      return null;
    })
    .finally(() => opening.delete(workspaceId));
  opening.set(workspaceId, made);
  return made;
}

/** Looks at a workspace's held lines again in a moment, once however many wait. */
function later(workspaceId: string) {
  if (retrying.has(workspaceId)) return;
  retrying.add(workspaceId);
  setTimeout(() => {
    retrying.delete(workspaceId);
    void deliver(workspaceId);
  }, RETRY_MS);
}

/**
 * Types the held lines of `workspaceId` into its Decider, opened or started first if need be. A line whose wait ended
 * meanwhile is dropped. Held while the Decider waits on a dialog of its own, the user types in it, or its Remote
 * Control menu is open: a line must never land in any of them.
 */
async function deliver(workspaceId: string) {
  const first = (queues.get(workspaceId) ?? []).find((entry) => entry.stands());
  if (!first) {
    queues.delete(workspaceId);
    return;
  }
  const id = await ensureDecider(workspaceId, first.agentId);
  if (!id) {
    const dropped = queues.get(workspaceId) ?? [];
    queues.delete(workspaceId);
    // No Decider: its waits are the user's again, and say so.
    for (const entry of dropped) entry.back();
    if (dropped.length > 0) toast.warning(messages(autonomyMessages).notOpened, { description: messages(autonomyMessages).notOpenedNext });
    return;
  }
  const live = (queues.get(workspaceId) ?? []).filter((entry) => entry.stands());
  if (live.length === 0) {
    queues.delete(workspaceId);
    return;
  }
  queues.set(workspaceId, live);
  const activity = agentActivityStore.getState().activities[id];
  // A chat's request is refused at once (`./deciderChat`): the line waits for that.
  if (!takesLines(id) || activity?.activity === "waiting" || dialogOnScreen(id) || remoteBusy(id) || hasUnsentInput(id) || typedAgo(id) < TYPING_PAUSE_MS) {
    later(workspaceId);
    return;
  }
  queues.delete(workspaceId);
  if (!homed.has(id)) {
    homed.add(id);
    homeDecider(workspaceId);
  }
  syncDeciderWires(workspaceId);
  const at = Date.now();
  delivered.set(id, [...(delivered.get(id) ?? []), ...live.map((entry) => ({ ...entry, at }))]);
  // In order, one write after the other (`ptySendText` queues a node's writes): Claude queues what comes while it works.
  const chat = isDeciderChat(id);
  for (const entry of live) {
    const line = `[dummyPlane] ${entry.line}`;
    // A chat queues what comes while it works, as Claude does.
    const sent = chat ? sendChatLine(id, line, { by: "agent" }) : ptySendLine(id, line);
    void sent.catch((error: unknown) => console.warn("line to the Decider not typed", error));
    // The wait goes to the Decider along its wire to the agent.
    pulseWire(entry.agentId, id);
  }
}

/**
 * Hands one wait of an autonomous agent to its workspace's Decider: `line` is typed into it as a dummyPlane line, now
 * or once it is free, as long as `stands` says the wait still does.
 */
export function handOver(agentId: string, line: string, stands: () => boolean, back: () => void = () => undefined) {
  const workspaceId = nodes()[agentId]?.workspaceId;
  if (!workspaceId) return;
  // One line of plain text: it carries an agent's words, and a newline or an Escape in it would send it early or leave the prompt.
  const plain = line.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  queues.set(workspaceId, [...(queues.get(workspaceId) ?? []), { line: plain, stands, agentId, back }]);
  void deliver(workspaceId);
}

/**
 * Hands back to the user the waits typed into the Decider `deciderId` that still stand: all of them (`all`: it waits on
 * a dialog of its own, or stopped), or those it got at least DECLINE_SETTLE_MS ago (it rests). The Decider has no tool
 * to decline: ending its turn, waiting or stopping with a wait still standing is how it leaves it to the user.
 */
function handBack(deciderId: string, all: boolean, now = Date.now()) {
  const lines = delivered.get(deciderId) ?? [];
  const going = lines.filter((entry) => all || now - entry.at >= DECLINE_SETTLE_MS);
  const kept = lines.filter((entry) => !going.includes(entry) && entry.stands());
  if (kept.length > 0) delivered.set(deciderId, kept);
  else delivered.delete(deciderId);
  for (const entry of going) if (entry.stands()) entry.back();
}

/**
 * Watches the Deciders that got lines: one that rests for DECLINE_SETTLE_MS, waits on a dialog of its own (the user is
 * needed there anyway), or stops, hands the waits it did not answer back to the user (`handBack`).
 */
export function installDeciderWatch(): () => void {
  const unsubscribe = agentActivityStore.subscribe((state, previous) => {
    for (const deciderId of [...delivered.keys()]) {
      const now = state.activities[deciderId];
      if (now === previous.activities[deciderId]) continue;
      clearTimeout(settling.get(deciderId));
      settling.delete(deciderId);
      // A chat's request is refused at once (`./deciderChat`): its wait is no dialog the user is needed at.
      const chat = isDeciderChat(deciderId);
      if (chat && now?.activity === "waiting") continue;
      if (!now || now.left || now.activity === "waiting") handBack(deciderId, true);
      else if (now.activity === "idle") {
        settling.set(
          deciderId,
          setTimeout(() => {
            settling.delete(deciderId);
            const still = agentActivityStore.getState().activities[deciderId];
            // A chat rests with no process of its own: the engine stops its Claude and resumes it.
            if (still?.activity === "idle" && still.since === now.since) handBack(deciderId, !chat && !isRunning(deciderId));
          }, DECLINE_SETTLE_MS),
        );
      }
    }
  });
  return () => {
    unsubscribe();
    for (const timer of settling.values()) clearTimeout(timer);
    settling.clear();
  };
}

/** The lines held for `workspaceId`'s Decider, for tests. */
export function heldLines(workspaceId: string): readonly string[] {
  return (queues.get(workspaceId) ?? []).map((entry) => entry.line);
}

/** Forgets every held line, opening and timer's mark: for tests. */
export function resetDeciders() {
  queues.clear();
  opening.clear();
  starting.clear();
  retrying.clear();
  delivered.clear();
  homed.clear();
  placedBy.clear();
  for (const timer of settling.values()) clearTimeout(timer);
  settling.clear();
}
