import { logInfo } from "@/app/log";
import { agentChanged } from "@/agents/agentChanges";
import { changeDid, type ChangeLine } from "@/agents/changeLine";
import { toastNews } from "@/agents/newsToast";
import { answersDialogs, canRunCommand } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import { dialogOf, type ScreenDialog } from "@/agents/dialogScreen";
import { ceilingOf } from "@/engine/chatMode";
import { isEngineNode } from "@/engine/nodes";
import { chatStore } from "@/engine/chatStore";
import { asksNow } from "@/engine/together/asks";
import { chatDialog } from "@/engine/together/dialog";
import { chatLine, lineIds } from "@/engine/together/lines";
import { heldByDialog, keepWaiting, pendingDialog } from "@/agents/dialogs";
import { agentsMessages } from "@/agents/messages";
import { optionIndex, optionWords, parentCommand, parentMayPick, pickOption, readDialog, type DialogContext, type ParentCommand, type ReadDialog } from "@/agents/parentControl";
import { remoteBusy } from "@/agents/remoteControl";
import { isLaunching } from "@/agents/spawnFamily";
import { spelledFor } from "@/agents/slashCommands";
import { talk } from "@/agents/talkWires";
import { messages } from "@/i18n";
import { ptySendText, ptyWrite, type AgentId } from "@/ipc/pty";
import { pendingEvents, TYPING_PAUSE_MS } from "@/mission/events";
import { deliveryPending } from "@/mission/launch";
import { sameName } from "@/mission/mission";
import { promptUp } from "@/mission/ready";
import { managedFleet, missionOf } from "@/mission/store";
import type { ChatMode } from "@/nodes/types";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { freshText, touchedAgo, typedAgo } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { isManagerRecord, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { refused, said, type ToolResult } from "./agentTools";
import { agentMessages } from "./messages";

/**
 * A parent's hold on its own sub-agents' terminals (`@/agents/parentControl`), so a team is not stuck waiting for the
 * user on what its parent can handle: run_command types /compact or /clear, answer_dialog
 * reads the dialog a sub-agent waits on and picks one of its options. A parent is the agent that opened it with
 * spawn_agent, a Manager for its team, a Fleet also for the Manager that runs its mission; a deeper one is its own
 * parent's. Every command that changes a conversation and every answer is shown to the user, and logged.
 */

const t = () => messages(agentMessages);

export const SUB_AGENT_TOOLS = new Set(["run_command", "answer_dialog"]);

/** Their specs: every role has them (an agent, a Manager, a Fleet). */
export function subAgentTools() {
  const d = t().tools;
  return [
    {
      name: "run_command",
      description: d.runCommand,
      inputSchema: {
        type: "object",
        properties: { agent: { type: "string", description: d.subAgent }, command: { type: "string", description: d.subAgentCommand } },
        required: ["agent", "command"],
      },
    },
    {
      name: "answer_dialog",
      description: d.answerDialog,
      inputSchema: {
        type: "object",
        properties: {
          agent: { type: "string", description: d.subAgent },
          dialog: { type: "string", description: d.dialogId },
          option: { type: "string", description: d.dialogOption },
        },
        required: ["agent"],
      },
    },
  ];
}

/** Within this of the user's last key, paste or click in a terminal, they may be answering its dialog themselves. */
export const USER_AT_IT_MS = 10_000;

export interface SubAgent {
  nodeId: string;
  name: string;
  /** A linked agent the user lent to the mission: its conversation was theirs before it. */
  linked?: boolean;
}

const nameOf = (nodeId: string) => {
  const record = nodesStore.getState().nodes[nodeId];
  const payload = terminalOf(record);
  return (record?.kind === "fleet" ? record.payload.name : payload && (payload.name || AGENTS[payload.agent].label)) || "An agent";
};

/**
 * The agents `callerId` acts on: those it opened with spawn_agent; for a Manager, its mission's team; for a Fleet,
 * also the Manager that runs its mission.
 */
export function subAgentsOf(callerId: string): SubAgent[] {
  const nodes = nodesStore.getState().nodes;
  const record = nodes[callerId];
  if (isManagerRecord(record)) {
    const fleetId = managedFleet(callerId);
    const members = (fleetId ? missionOf(nodes[fleetId])?.members : undefined) ?? [];
    // A terminal that took a second sub-task is listed once.
    return members.filter((m, i) => members.findIndex((other) => other.nodeId === m.nodeId) === i).map((m) => ({ nodeId: m.nodeId, name: m.name, linked: m.linked }));
  }
  const spawned = Object.keys(nodes)
    .filter((id) => terminalOf(nodes[id])?.spawnedBy === callerId)
    .map((id) => ({ nodeId: id, name: nameOf(id) }));
  const manager = record?.kind === "fleet" ? missionOf(record)?.manager : undefined;
  return manager && nodes[manager] ? [...spawned, { nodeId: manager, name: nameOf(manager) }] : spawned;
}

/** The sub-agent of `callerId` that `raw` names, by id or by name; else why none. */
function subAgentNamed(callerId: string, raw: unknown): SubAgent | string {
  const p = t().parent;
  const mine = subAgentsOf(callerId);
  const names = mine.map((a) => a.name).join(", ");
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return p.whom(names);
  const byId = mine.find((a) => a.nodeId === name);
  if (byId) return byId;
  const found = mine.filter((a) => sameName(a.name, name));
  if (found.length > 1) return p.ambiguous(name, found.map((a) => a.nodeId).join(", "));
  return found[0] ?? p.notYours(name, names);
}

/**
 * The mission whose Fleet or Manager `callerId` is, as a dialog's answer sees it (`parentMayPick`): its agents'
 * permission mode. Undefined for an ordinary parent: an agent and the sub-agents it opened.
 */
function missionRole(callerId: string): DialogContext["mission"] {
  const nodes = nodesStore.getState().nodes;
  const record = nodes[callerId];
  if (record?.kind === "fleet") return { mode: missionOf(record)?.permission };
  if (!isManagerRecord(record)) return undefined;
  const fleetId = managedFleet(callerId);
  // A Manager whose mission is gone: no mode, the user's usual Ask.
  return { mode: fleetId ? missionOf(nodes[fleetId])?.permission : undefined };
}

/**
 * The chat whose word `callerId`'s Yes would be, by the mode it is held to: itself, or the one it was opened under, through
 * the terminals between. One that is gone counts as asking. Undefined for a parent under no chat.
 */
function chatOver(callerId: string): ChatMode | undefined {
  const nodes = nodesStore.getState().nodes;
  const seen = new Set<string>();
  let id: string | undefined = callerId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const payload = terminalOf(nodes[id]);
    if (payload?.engine) return ceilingOf(id);
    // A chat in terminal view is held to its chat's mode, as in chat view.
    if (payload?.chatAside) return payload.chatAside.mode ?? "asks";
    if (!payload?.underChat) return id === callerId ? undefined : "asks";
    id = payload.spawnedBy;
  }
  return "asks";
}

/** What is known of a dialog of `callerId`'s sub-agent as it answers: read again at each use, as a chat's mode may change. */
const contextOf = (callerId: string, read: ReadDialog, held: boolean, decider: DeciderPick | undefined): DialogContext =>
  // A Decider answers for the user, whatever mode it runs in itself.
  ({ guard: read.guard, held, mission: missionRole(callerId), ...(decider ? { decider: { lines: read.lines } } : { chat: chatOver(callerId) }) });

/** The CLI in a sub-agent's terminal. */
const cliOf = (nodeId: string): AgentId | undefined => sessionOf(nodesStore.getState().nodes[nodeId])?.agent;

/**
 * Why a command typed now would not land on its CLI's empty prompt, or null when it would: it is stopped or still
 * starting, a dialog waits, it works (a command typed then waits in its queue and runs later, into other work), its
 * prompt is not up, the user writes in it, or lines dummyPlane holds for it would go first.
 */
export function notAtPrompt(agent: SubAgent, cli: AgentId): string | null {
  const p = t().parent;
  const id = agent.nodeId;
  const activity = agentActivityStore.getState().activities[id];
  if (!isRunning(id) || activity?.left) return p.stopped(agent.name);
  if (isLaunching(id) || deliveryPending(id)) return p.starting(agent.name);
  // A chat has no screen nor prompt: it is free when it neither waits nor works, and nothing is written or held for it.
  if (isEngineNode(id)) {
    if (activity?.activity === "waiting") return p.dialogFirst(agent.name);
    if (activity?.activity === "working") return p.working(agent.name);
    if (chatStore.getState().drafts[id]?.trim()) return p.userTyping(agent.name);
    return pendingEvents(id).length > 0 ? p.linesFirst(agent.name) : null;
  }
  const screen = freshText(id, 50);
  if (dialogOf(screen, cli) || (pendingDialog(id)?.options.length ?? 0) > 0) return p.dialogFirst(agent.name);
  if (activity?.activity === "working") return p.working(agent.name);
  if (!promptUp(cli, screen)) return p.notAtPrompt(agent.name);
  if (hasUnsentInput(id) || typedAgo(id) < TYPING_PAUSE_MS) return p.userTyping(agent.name);
  if (remoteBusy(id) || pendingEvents(id).length > 0) return p.linesFirst(agent.name);
  return null;
}

/** The user sees what a parent did in its sub-agent's terminal, and the log keeps it. */
function shown(callerId: string, line: ChangeLine, toUser: boolean) {
  logInfo(`sub-agent control: ${changeDid(line)}: ${line.what}`);
  if (toUser) toastNews(callerId, line.what, { description: changeDid(line) });
}

async function runCommand(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const p = t().parent;
  const agent = subAgentNamed(callerId, args.agent);
  if (typeof agent === "string") return refused(agent);
  const command = parentCommand(args.command);
  if (typeof command === "string") return refused(command);
  if (isEngineNode(agent.nodeId)) return runChatCommand(callerId, agent, command);
  // A CLI whose prompt dummyPlane cannot tell is up takes no command from here.
  const cli = cliOf(agent.nodeId);
  if (!cli || !canRunCommand(cli)) return refused(p.noCommands(agent.name, cli ? AGENTS[cli].label : ""));
  // Its own words for it ("/compress" for Gemini's /compact); one its CLI has none for is refused, named.
  const line = spelledFor(cli, command.line);
  if (line === null) return refused(p.noSuchCommand(agent.name, AGENTS[cli].label, `/${command.name}`));
  if (command.name === "clear" && agent.linked) return refused(p.clearLinked(agent.name));
  const busy = notAtPrompt(agent, cli);
  if (busy) return refused(busy);
  // Typed now, not queued: held back, it could run later into work given meanwhile (`sendCommand`'s queue).
  await ptySendText(agent.nodeId, line);
  talk(callerId, agent.nodeId);
  shown(callerId, messages(agentsMessages).parentControl.ran(nameOf(callerId), agent.name, line), command.changes);
  return said(p.ran(agent.name, line, command.name === "clear"));
}

/**
 * `run_command` on a chat: its Claude takes /compact and /clear as a message, which the engine keeps in the chat's
 * history whatever the command forgets.
 */
async function runChatCommand(callerId: string, agent: SubAgent, command: ParentCommand): Promise<ToolResult> {
  const p = t().parent;
  if (command.name === "clear" && agent.linked) return refused(p.clearLinked(agent.name));
  // Never launched, there is nothing to compact: as a first message it would be its task.
  if (!terminalOf(nodesStore.getState().nodes[agent.nodeId])?.engine?.launched) return refused(p.noChatYet(agent.name));
  const busy = notAtPrompt(agent, "claude");
  if (busy) return refused(busy);
  await chatLine(agent.nodeId, command.line, lineIds());
  talk(callerId, agent.nodeId);
  shown(callerId, messages(agentsMessages).parentControl.ran(nameOf(callerId), agent.name, command.line), command.changes);
  return said(p.ranChat(agent.name, command.line, command.name === "clear"));
}

/** A dialog as the parent reads it: its lines, its options and which it may pick, and its id to answer it with. */
function described(agent: SubAgent, read: ReadDialog, context: DialogContext, refuses = (option: string) => parentMayPick(read.dialog, option, context)): ToolResult {
  const options = read.dialog.options.map((option) => {
    const why = refuses(option);
    return why ? { option, may_pick: false, why } : { option, may_pick: true };
  });
  const any = options.some((o) => o.may_pick);
  return said(
    JSON.stringify(
      {
        agent: agent.name,
        kind: read.dialog.kind,
        dialog: read.id,
        ...(read.guard ? { guard: true } : {}),
        lines: read.lines,
        options,
        next: any ? t().parent.howToAnswer(agent.name, read.id) : t().parent.usersOnly(agent.name),
      },
      null,
      2,
    ),
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function answerDialog(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const agent = subAgentNamed(callerId, args.agent);
  if (typeof agent === "string") return refused(agent);
  return answerDialogOf(callerId, agent, args);
}

/** What a Decider's answer_dialog adds (`./deciderTools`): what it picked is told, once the keys are sent. */
export interface DeciderPick {
  picked(choice: string, dialog: ScreenDialog): void;
}

/**
 * answer_dialog on `agent`, one the caller may act on: its sub-agent, or for a Decider (`decider`) an autonomous agent
 * of its workspace (`./deciderTools`). A Decider's answer is held to the Decider's policy (`parentMayPick`), draws no
 * talk wire (it answers for the user, it does not talk with the agent: its own wire lights, `decider.picked`), and goes
 * to the notification panel too.
 */
export async function answerDialogOf(callerId: string, agent: SubAgent, args: Record<string, unknown>, decider?: DeciderPick): Promise<ToolResult> {
  const p = t().parent;
  const id = agent.nodeId;
  const cli = cliOf(id);
  // Only the dialogs of a CLI whose screen is read (`@/agents/dialogScreen`: the capability table's `dialogs`).
  if (!cli || !answersDialogs(cli)) return refused(p.unreadable(agent.name));
  if (!isRunning(id)) return refused(p.stopped(agent.name));
  if (isEngineNode(id)) return answerChatDialog(callerId, agent, args, decider);
  // Two signs it waits: its CLI's (or a hold's, `@/agents/dialogs`), and a dialog drawn at the bottom of its screen.
  const pending = pendingDialog(id);
  const read = readDialog(freshText(id, 50), cli);
  if (!pending) return refused(p.noDialog(agent.name));
  if (!read) return refused(p.unread(agent.name));
  const option = typeof args.option === "number" ? String(args.option) : typeof args.option === "string" ? args.option.trim() : "";
  // Held from opening, it asks about its CLI's own setup, no task's request (`parentMayPick`).
  const context = () => contextOf(callerId, read, heldByDialog(id), decider);
  if (!option) return described(agent, read, context());
  if (args.dialog !== read.id) return refused(typeof args.dialog === "string" && args.dialog ? p.changed : p.readFirst(agent.name));
  const index = optionIndex(read.dialog.options, option);
  if (index === null) return refused(p.noSuchOption(option, read.dialog.options));
  const choice = read.dialog.options[index];
  const why = parentMayPick(read.dialog, choice, context());
  if (why) return refused(why);
  // The user may be answering it themselves: they pressed a key, pasted or clicked in it a moment ago.
  if (hasUnsentInput(id) || touchedAgo(id) < USER_AT_IT_MS) return refused(p.userAtIt(agent.name));
  if (remoteBusy(id)) return refused(p.linesFirst(agent.name));
  // Read again right before each key: the same dialog, its cursor where it should be, still the caller's to pick, or nothing is sent.
  const still = () => (parentMayPick(read.dialog, choice, context()) === null ? readDialog(freshText(id, 50), cli) : null);
  const failed = await pickOption({ read: still, press: (keys) => ptyWrite(id, keys), wait: sleep }, read.id, index);
  if (failed) return refused(parentMayPick(read.dialog, choice, context()) ?? failed);
  // A question of several parts goes on to its next part: its wait goes on with it, as it began.
  const more = await asksMore(id, cli, read.id);
  if (more) keepWaiting(id, pending.since, pending.title || undefined);
  return answered(callerId, agent, read, choice, more, decider);
}

/**
 * `answer_dialog` on a chat: what it waits on, read from the engine and shaped as a terminal's dialog, under the same
 * policy (`parentMayPick`); a pick answers the engine. Its id is the request's, so a later request is never answered.
 */
async function answerChatDialog(callerId: string, agent: SubAgent, args: Record<string, unknown>, decider?: DeciderPick): Promise<ToolResult> {
  const p = t().parent;
  const id = agent.nodeId;
  const now = await asksNow(id).catch(() => null);
  if (!now) return refused(t().chat.unread);
  const waiting = chatDialog(now.asked);
  if (!waiting) return refused(p.noDialog(agent.name));
  const { read, users } = waiting;
  const context = contextOf(callerId, read, false, decider);
  // Words not all there to read: nothing for a Decider, a No alone for a parent. A secret, typing, ticking: the user's.
  const refuses = (option: string) => {
    if (users === "unread" && (decider || !/^no\b/i.test(optionWords(option)))) return t().chat.unreadable(agent.name);
    return users && users !== "unread" ? p.usersOnly(agent.name) : parentMayPick(read.dialog, option, context);
  };
  const option = typeof args.option === "number" ? String(args.option) : typeof args.option === "string" ? args.option.trim() : "";
  if (!option) return described(agent, read, context, refuses);
  if (args.dialog !== read.id) return refused(typeof args.dialog === "string" && args.dialog ? p.changed : p.readFirst(agent.name));
  const index = optionIndex(read.dialog.options, option);
  if (index === null) return refused(p.noSuchOption(option, read.dialog.options));
  const choice = read.dialog.options[index];
  const why = refuses(choice);
  if (why) return refused(why);
  if (chatStore.getState().drafts[id]?.trim()) return refused(p.userAtIt(agent.name));
  const more = await waiting.pick(index).then(
    (left) => left === "more",
    () => null,
  );
  // Not taken: answered meanwhile, or gone with its run.
  if (more === null) return refused(p.changed);
  return answered(callerId, agent, read, choice, more, decider);
}

/** What follows a pick that went: told to the user, or to the Decider's watch, and said to the caller. */
function answered(callerId: string, agent: SubAgent, read: ReadDialog, choice: string, more: boolean, decider?: DeciderPick): ToolResult {
  const p = t().parent;
  const id = agent.nodeId;
  const line = messages(agentsMessages).parentControl.answered(nameOf(callerId), agent.name, read.dialog.question ?? read.dialog.title, choice);
  if (decider) {
    decider.picked(choice, read.dialog);
    logInfo(`sub-agent control: ${changeDid(line)}: ${line.what}`);
    // Its toast and its entry in the notification panel, which keeps what was answered for the user.
    agentChanged({ agentId: callerId, workspaceId: nodesStore.getState().nodes[callerId]?.workspaceId ?? "", nodeId: id, text: line });
  } else {
    talk(callerId, agent.nodeId);
    shown(callerId, line, true);
  }
  return said(more ? p.answeredMore(agent.name, choice) : p.answered(agent.name, choice));
}

/** How long a pick's effect is watched for: the dialog gone, or its next part drawn. */
export const AFTER_PICK_MS = 1500;
/** How often the screen is read meanwhile. */
const AFTER_PICK_STEP_MS = 100;

/**
 * Whether the dialog `pickedId` was picked in left more of it on node `id`'s screen once the pick took: another dialog
 * drawn where it stood (Claude's next tab of a question, its Submit). The same dialog still drawn after `AFTER_PICK_MS`
 * says nothing new: it is not counted as more.
 */
async function asksMore(id: string, cli: AgentId, pickedId: string): Promise<boolean> {
  for (let waited = 0; waited < AFTER_PICK_MS; waited += AFTER_PICK_STEP_MS) {
    await sleep(AFTER_PICK_STEP_MS);
    const now = readDialog(freshText(id, 50), cli);
    if (!now) return false;
    if (now.id !== pickedId) return isRunning(id);
  }
  return false;
}

/** One call of these tools, by name; null when `name` is none of them. */
export function subAgentTool(callerId: string, name: string, args: Record<string, unknown>): Promise<ToolResult> | null {
  if (name === "run_command") return runCommand(callerId, args);
  if (name === "answer_dialog") return answerDialog(callerId, args);
  return null;
}
