import { notifyPerson, onNotificationClick, withdrawFor, type Shown } from "@/app/osNotify";
import { askedWords } from "@/agents/asksPerson";
import { knownNode, knownNodes } from "@/agents/canvasAgents";
import { anyAgent, everyWaitingAgent, type WaitingAgent } from "@/agents/waitingAgents";
import { otherProjectName } from "@/agents/waitingElsewhere";
import { chatOf } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { engineMessages } from "@/engine/messages";
import { messages } from "@/i18n";
import { memberOf } from "@/mission/store";
import { recordNotification } from "@/notifications/capture";
import { reachAgent } from "@/notifications/reachAgent";
import { notificationsStore } from "@/notifications/store";
import { agentActivityStore, personActivities } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { nodesStore, terminalOf } from "@/store/nodes";
import { textQuestionsStore } from "@/store/textQuestions";
import { getCurrentWindow } from "@/host";
import { shellMessages } from "./messages";

const warn = (error: unknown) => console.warn("Windows notification failed", error);

/**
 * How long a sub-agent's or a mission member's wait is left to its parent or its Manager, which hear of it and may
 * answer it themselves: still waiting after this, it is the person's.
 */
export const PARENT_ANSWERS_MS = 45_000;

/** The tag of the notification of `nodeId`'s wait that began at `since`. */
export const waitTag = (nodeId: string, since: number) => `wait:${nodeId}:${since}`;

/**
 * What an agent waits for, in a line fit for a notification (the panel's too): the question's first words, never a
 * command, a file's content, a secret or a whole message. An engine chat's approval says its kind alone; a question
 * its first words; a terminal's own sentence ("Claude needs your permission to use Bash") its first words.
 */
export function noticeLine(message: string | undefined): string {
  const t = messages(engineMessages).approval;
  const fixed = messages(shellMessages).notification.question;
  if (!message?.trim()) return fixed;
  for (const kind of [t.command, t.fileChange, t.other, t.secret]) if (message.startsWith(kind)) return kind;
  if (message.startsWith(`${t.question}:`)) return `${t.question}: ${askedWords(message.slice(t.question.length + 1).trim(), 48)}`;
  if (message === t.question) return t.question;
  return askedWords(message);
}

/**
 * A question for the notification panel, whatever the window and the "Windows notifications" setting: the
 * Windows notification's words, the agent as its plane, unread until the agent no longer waits.
 */
function recordQuestion(nodeId: string) {
  const agent = everyWaitingAgent().find((a) => a.id === nodeId);
  if (!agent) return;
  const t = messages(shellMessages).notification;
  recordNotification({ type: "question", kind: "info", title: t.title(agent.name, stateOf(agent)), description: bodyOf(agent), context: { nodeId, workspaceId: agent.workspaceId } });
}

/** The state the notification's title says: Waiting, or Blocked for a member whose report asks the person. */
function stateOf(agent: WaitingAgent): string {
  const t = messages(shellMessages).notification;
  return agent.decision === "blocked" ? t.blocked : t.waiting;
}

/** The notification's line: the decision's a Fleet waits on, in fixed words, or what its agent asks. */
function bodyOf(agent: WaitingAgent): string {
  const t = messages(shellMessages).notification;
  return agent.decision ? t.decision[agent.decision] : noticeLine(agent.message);
}

/** A notification's body, with the project of its agent first when that is not the one on screen. */
export function bodyIn(workspaceId: string | undefined, line: string): string {
  const project = workspaceId === undefined ? null : otherProjectName(workspaceId);
  return project === null ? line : messages(shellMessages).notification.elsewhere(project, line);
}

/**
 * A Windows notification for an agent that has been held long on the user (`@/mission/stalls`), while the window is
 * not in front: a login that ran out overnight is seen nowhere else. Its panel entry and popup are the caller's.
 */
export async function alertStuck(nodeId: string, title: string, body: string) {
  await notifyPerson({ tag: `stuck:${nodeId}:${Date.now()}`, nodeId, title, body: bodyIn(nodesStore.getState().nodes[nodeId]?.workspaceId, body), calls: true });
}

/** The panel's questions whose agent does not wait (any more): answered, or no longer asked. */
function readAnsweredQuestions() {
  const activities = personActivities();
  const asked = new Set(notificationsStore.getState().entries.flatMap((e) => (e.type === "question" && !e.read && e.plane.nodeId ? [e.plane.nodeId] : [])));
  for (const nodeId of asked) if (activities[nodeId]?.activity !== "waiting") notificationsStore.getState().markQuestionsRead(nodeId);
}

/** It is on the team of a running mission, one whose canvas was not read included (`memberOf` knows only the others). */
export const inMission = (nodeId: string): boolean =>
  memberOf(nodeId) !== null ||
  Object.values(knownNodes()).some((record) => record.kind === "fleet" && record.payload.mission?.state === "en_cours" && !nodesStore.getState().nodes[nodeId] && record.payload.mission.members.some((member) => member.nodeId === nodeId));

/** It works for a parent or a Manager, which hears of its waits first. */
function answeredAbove(nodeId: string): boolean {
  const record = knownNode(nodeId);
  return (record?.kind === "terminal" && !!record.payload.spawnedBy && !!knownNode(record.payload.spawnedBy)) || inMission(nodeId);
}

/** Whether no paired browser may answer it: the guard's question. A terminal's may be one and is not told apart; a Fleet's decision is a browser's too. */
function onlyHere(nodeId: string): boolean {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload?.engine) return payload !== undefined;
  return waitingOn(payload.engine.threadId, chatOf(nodeId)).approvals.some((one) => one.guarded);
}

async function alertFor(nodeId: string, since: number) {
  const agent = everyWaitingAgent().find((a) => a.id === nodeId);
  if (!agent || agent.since !== since) return;
  const t = messages(shellMessages).notification;
  await notifyPerson({ tag: waitTag(nodeId, since), nodeId, title: t.title(agent.name, stateOf(agent)), body: bodyIn(agent.workspaceId, bodyOf(agent)), calls: true, onlyHere: onlyHere(nodeId) });
}

/**
 * A click on a notification: back to the window, on the agent, its project and its tab opened first when they are
 * not on screen (`reachAgent`). Rust has brought the window up already; this does it again for a window it missed.
 */
async function comeBack({ nodeId, finished }: Shown) {
  const appWindow = getCurrentWindow();
  await appWindow.unminimize().catch(warn);
  await appWindow.setFocus().catch(warn);
  const agent = finished ? anyAgent(nodeId) : (everyWaitingAgent().find((a) => a.id === nodeId) ?? anyAgent(nodeId));
  if (agent) await reachAgent(agent);
}

/**
 * A Windows notification when an agent starts waiting while the window is not in front, one per wait, with the
 * agent's name and what it asks in a few words; the taskbar flashes. Taken away once the agent no longer waits. A
 * sub-agent's or mission member's wait is first its parent's or Manager's to answer: told only if it still waits
 * PARENT_ANSWERS_MS later. The question is kept in the notification panel too, read once the agent no longer waits.
 * Installed after the activity snapshot, so a reload does not repeat the waits already known; a question kept from
 * before whose agent no longer waits is read then. Every project whose agents run is heard. A Fleet that waits on a
 * decision its panel asks (a plan's go-ahead, Land, Clean up) waits as an agent's question does (`personActivities`),
 * but one found standing as its Fleet is first read is not told again. An autonomous agent's wait that the Decider
 * answers is told only if it goes back to the user (`@/store/deciderWaits`): then, as a wait that starts.
 */
export function installWaitingAlerts(): () => void {
  const stopClicks = onNotificationClick((about) => void comeBack(about).catch(warn));
  const later = new Map<string, ReturnType<typeof setTimeout>>();
  const cancel = (nodeId: string) => {
    clearTimeout(later.get(nodeId));
    later.delete(nodeId);
  };
  readAnsweredQuestions();
  let previous = personActivities();
  const changed = () => {
    const now = personActivities();
    if (now === previous) return;
    const before = previous;
    previous = now;
    for (const [nodeId, { activity, decision, since, asks }] of Object.entries(now)) {
      if (activity !== "waiting" || before[nodeId]?.activity === "waiting") continue;
      // A question in its last reply is told as its turn ends (`./askedAlert`).
      if (asks) continue;
      // A wait kept after a parent's pick of one part (`@/agents/dialogs` keepWaiting) was told as it began; one the
      // Decider hands back (read as with the Decider until then) is news.
      if (now[nodeId].kept && !before[nodeId]?.deciding) continue;
      if (decision && fleetDecisionsStore.getState().decisions[nodeId]?.standing) continue;
      recordQuestion(nodeId);
      cancel(nodeId);
      if (answeredAbove(nodeId)) later.set(nodeId, setTimeout(() => void alertFor(nodeId, since).catch(warn), PARENT_ANSWERS_MS));
      else void alertFor(nodeId, since).catch(warn);
    }
    // Out of waiting by any way: it works again, goes idle, its decision is taken, or its process ended and it left the list.
    for (const [nodeId, { activity }] of Object.entries(before)) {
      if (activity === "waiting" && now[nodeId]?.activity !== "waiting") {
        cancel(nodeId);
        notificationsStore.getState().markQuestionsRead(nodeId);
        withdrawFor(nodeId, "wait:");
        withdrawFor(nodeId, "stuck:");
      }
    }
  };
  const unsubscribe = agentActivityStore.subscribe(changed);
  const unsubscribeDecisions = fleetDecisionsStore.subscribe(changed);
  const unsubscribeDecider = deciderWaitsStore.subscribe(changed);
  const unsubscribeQuestions = textQuestionsStore.subscribe(changed);
  return () => {
    unsubscribe();
    unsubscribeDecisions();
    unsubscribeDecider();
    unsubscribeQuestions();
    for (const nodeId of [...later.keys()]) cancel(nodeId);
    stopClicks();
  };
}
