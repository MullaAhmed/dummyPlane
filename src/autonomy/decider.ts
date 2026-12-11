import { toast } from "sonner";
import { logInfo } from "@/app/log";
import { quietly } from "@/agents/arrivals";
import { isAgentCli } from "@/agents/capabilities";
import { isClosedNode } from "@/agents/closedNode";
import { holdFor } from "@/agents/dialogs";
import { wakeFinished } from "@/agents/finishedStop";
import { NODE_GAP } from "@/agents/groupLayout";
import { remoteBusy } from "@/agents/remoteControl";
import { sceneAccess } from "@/agents/sceneAccess";
import { markLaunching } from "@/agents/spawnFamily";
import { addTerminal } from "@/agents/terminals";
import { messages } from "@/i18n";
import { ptySendText, ptyWrite } from "@/ipc/pty";
import { deciderMessages } from "@/mcp/deciderMessages";
import { TYPING_PAUSE_MS } from "@/mission/events";
import { claudeUp, whenReady } from "@/mission/ready";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { newTerminalPayload, relaunchMode } from "@/nodes/terminal/launch";
import { freshText, quietFor, typedAgo } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { autonomyMessages } from "./messages";

/**
 * The Decider: one Claude terminal per workspace that answers for the user the waits of the workspace's autonomous
 * agents (`./dispatch` hands them over, `@/mcp/deciderTools` are its tools). Opened beside the first autonomous agent
 * that needs it, then reused; a node like any agent, which the user may rename, watch, type into or close, recognised
 * by its payload's mark. It runs on the smartest model at its highest effort, in the Ask permission mode: an edit or a
 * command of its own would wait for the user rather than happen.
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
export const isDecider = (nodeId: string): boolean => terminalOf(nodes()[nodeId])?.decider === true;

/**
 * Whether `nodeId` is an autonomous agent: switched on in its Edit tab, an agent's CLI (no plain shell nor command),
 * neither a Decider nor a mission's Manager, which its Fleet answers for.
 */
export function isAutonomous(nodeId: string): boolean {
  const payload = terminalOf(nodes()[nodeId]);
  return payload?.autonomous === true && !payload.decider && !payload.role && isAgentCli(payload.agent);
}

/** The Decider of `workspaceId` on its canvas, if one is: a closed one waits for Ctrl+Z, and is none. */
export function deciderOf(workspaceId: string): string | null {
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
}

/** The lines waiting for each workspace's Decider. */
const queues = new Map<string, Handed[]>();
/** Each workspace's Decider being opened or started again: one at a time, the waits of the meanwhile wait for it. */
const opening = new Map<string, Promise<string | null>>();
/** Deciders whose session is starting: a line typed now could land in their shell. */
const starting = new Set<string>();
/** Workspaces with a look at their held lines programmed. */
const retrying = new Set<string>();

/**
 * Whether a line typed now reaches the Decider's Claude: it runs, is not starting, has not exited to its shell, and
 * its prompt box is on screen. Never on its word alone: the line carries an agent's untrusted text.
 */
function takesLines(id: string): boolean {
  const activity = agentActivityStore.getState().activities[id];
  return isRunning(id) && !starting.has(id) && !activity?.left && claudeUp(freshText(id, 50));
}

/** The Decider's first task, typed once its session opens. */
async function brief(id: string) {
  await ptySendText(id, messages(deciderMessages).brief(DECIDER_MODEL.label));
}

/** Waits for the Decider's prompt, as a sub-agent's delivery does (`@/agents/spawn`); a question only the user answers holds it meanwhile. */
function ready(id: string): Promise<boolean> {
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
  const payload = newTerminalPayload({ title: t.title, cwd: agent.cwd, agent: "claude", command: "", shell: agent.shell, accountId: agent.accountId }, t.name);
  payload.model = DECIDER_MODEL.id;
  payload.effort = DECIDER_EFFORT;
  payload.permission = "ask";
  payload.decider = true;
  // Right of the agent that needed it, NODE_GAP apart; the placement then moves it clear of any neighbour.
  const element = sceneAccess(workspaceId)
    ?.elements()
    .find((e) => e.id === besideId && !e.isDeleted);
  const center = element ? { x: element.x + element.width * 1.5 + NODE_GAP, y: element.y + element.height / 2 } : { x: 0, y: 0 };
  // It arrives on its own: the user may be typing elsewhere, so the view and the keyboard stay where they are.
  const id = await addTerminal(workspaceId, payload, center, null, quietly("decider"));
  if (!id) return null;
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
  const existing = deciderOf(workspaceId);
  if (existing && takesLines(existing)) return Promise.resolve(existing);
  const under = opening.get(workspaceId);
  if (under) return under;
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
    const dropped = queues.get(workspaceId)?.length ?? 0;
    queues.delete(workspaceId);
    if (dropped > 0) toast.warning(messages(autonomyMessages).notOpened);
    return;
  }
  const live = (queues.get(workspaceId) ?? []).filter((entry) => entry.stands());
  if (live.length === 0) {
    queues.delete(workspaceId);
    return;
  }
  queues.set(workspaceId, live);
  const activity = agentActivityStore.getState().activities[id];
  if (!takesLines(id) || activity?.activity === "waiting" || remoteBusy(id) || hasUnsentInput(id) || typedAgo(id) < TYPING_PAUSE_MS) {
    later(workspaceId);
    return;
  }
  queues.delete(workspaceId);
  // In order, one write after the other (`ptySendText` queues a node's writes): Claude queues what comes while it works.
  for (const entry of live) {
    void ptySendText(id, `[dummyPlane] ${entry.line}`).catch((error: unknown) => console.warn("line to the Decider not typed", error));
  }
}

/**
 * Hands one wait of an autonomous agent to its workspace's Decider: `line` is typed into it as a dummyPlane line, now
 * or once it is free, as long as `stands` says the wait still does.
 */
export function handOver(agentId: string, line: string, stands: () => boolean) {
  const workspaceId = nodes()[agentId]?.workspaceId;
  if (!workspaceId) return;
  // One line of plain text: it carries an agent's words, and a newline or an Escape in it would send it early or leave the prompt.
  const plain = line.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  queues.set(workspaceId, [...(queues.get(workspaceId) ?? []), { line: plain, stands, agentId }]);
  void deliver(workspaceId);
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
}
