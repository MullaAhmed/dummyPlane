import { talk } from "@/agents/talkWires";
import { AGENTS } from "@/agents/catalog";
import { groupMatesOf, linkedAgentsOf, type LinkedAgent } from "@/agents/agentLinks";
import { wakeable, wakeFinished, wakingUp } from "@/agents/finishedStop";
import { fullCap, whoWaits } from "@/agents/seats";
import { MAX_TITLE } from "@/agents/spawn";
import { atWork, hasReported, holdWake, isCapped, isLaunching, releaseWake, spawnedByOf, unmarkReported } from "@/agents/spawnFamily";
import { clip } from "@/agents/taskSummary";
import { cardToCarry, carryNamed, handCard, reopenCards } from "@/kanban/carriedCards";
import { messages } from "@/i18n";
import { notify, sendCommand } from "@/mission/events";
import { oneLine, sameName } from "@/mission/mission";
import { fleetNameOf } from "@/mission/manager";
import { agentState, canvasKnown, linkedTeamAgents, missionOf, missionPeers } from "@/mission/store";
import { agentScreen, onScreen } from "@/engine/together/screen";
import type { LineOutcome } from "@/engine/together/lines";
import { isEngineNode } from "@/engine/nodes";
import { MAX_STORED_TASK, type TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { endName } from "@/agents/elsewhere/link";
import type { SeenLink } from "@/agents/elsewhere/links";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { refused, said, type ToolResult } from "./agentTools";
import { cutWhole } from "@/lib/cut";
import { fleetNamed, fleetPeers, messageFleet } from "./handOff";
import { elsewhereOf, listedElsewhere, messageElsewhere, readElsewhere } from "./elsewhereLinks";
import { editMessages } from "./editMessages";
import { linkAgentTool } from "./linkAgent";
import { agentMessages } from "./messages";
import { outAgentState } from "./protocol";
import { groupStateOf } from "./groupState";

/**
 * The tools of two agents linked by a wire (`@/agents/agentLinks`): list, message
 * and read each other, either way round, with no fleet; and link_agent, an agent
 * wiring itself to another (`./linkAgent.ts`). A Fleet has the first three for the agents the user wired to it
 * (`fleetLinkTools`), never link_agent. A message goes
 * through the same line queue as a sub-agent's report (`notify`): it waits while
 * a dialog is open in the receiving terminal, so it never answers one.
 *
 * An agent linked to one of another canvas lists it and messages it too, and nothing more (`./elsewhereLinks.ts`).
 */

const t = () => messages(agentMessages);

/** linked_agents, message_agent and read_agent, worded for an agent or for a Fleet (`fleetLinkTools`). */
function peerSpecs(fleet: boolean) {
  const d = t().tools;
  return [
    { name: "linked_agents", description: fleet ? d.linkedAgentsFleet : d.linkedAgents, inputSchema: { type: "object", properties: {} } },
    {
      name: "message_agent",
      description: fleet ? d.messageAgentFleet : d.messageAgent,
      inputSchema: {
        type: "object",
        properties: {
          agent: { type: "string", description: d.linkedAgent },
          text: { type: "string", description: d.messageText },
          // New work for a sub-agent that reported: a Fleet's wired agents are the user's, not its sub-agents.
          ...(fleet ? {} : { title: { type: "string", maxLength: MAX_TITLE, description: d.messageTitle }, card: { type: "string", description: messages(editMessages).carry.messageArg } }),
        },
        required: ["agent", "text"],
      },
    },
    {
      name: "read_agent",
      description: fleet ? d.readAgentFleet : d.readAgent,
      inputSchema: {
        type: "object",
        properties: { agent: { type: "string", description: d.linkedAgent }, lines: { type: "integer", minimum: 1, maximum: 200, description: d.readLines } },
        required: ["agent"],
      },
    },
  ];
}

/** Their specs, after the agent's own tools (`./agentTools.ts`). */
export function linkTools() {
  const d = t().tools;
  return [
    ...peerSpecs(false),
    {
      name: "link_agent",
      description: d.linkAgent,
      inputSchema: { type: "object", properties: { agent: { type: "string", description: d.linkAgentWhom } }, required: ["agent"] },
    },
  ];
}

/** A Fleet's: the first three only, for the agents wired to it. link_agent is an agent's, which it is refused. */
export const fleetLinkTools = () => peerSpecs(true);

/** The names a Fleet is answered to (`linkTool`). */
export const FLEET_LINK_TOOLS = new Set(["linked_agents", "message_agent", "read_agent"]);

const isFleet = (nodeId: string) => nodesStore.getState().nodes[nodeId]?.kind === "fleet";

const nameOf = (nodeId: string) => {
  if (isFleet(nodeId)) return fleetNameOf(nodeId);
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  return payload ? payload.name || AGENTS[payload.agent].label : "An agent";
};

/**
 * How a linked agent stands to the caller: the one that spawned it, one it spawned, a plain link, or an agent of its
 * group no wire joins it to yet (`group`).
 */
function relationOf(nodeId: string, peer: LinkedAgent): string {
  if (spawnedByOf(nodeId) === peer.nodeId) return "parent";
  if (spawnedByOf(peer.nodeId) === nodeId) return "sub-agent";
  return peer.group ? "group" : "linked";
}

/**
 * The agents `nodeId` reaches: those wired to it; the other agents of its group with no wire yet (`groupMatesOf`); and,
 * in a mission its Manager runs, its Manager and its teammates with no wire yet (`missionPeers`). The first message to
 * one with no wire draws one. Null when its canvas was never read and it has no teammate.
 */
function reachable(nodeId: string): LinkedAgent[] | null {
  if (isFleet(nodeId)) return wiredTo(nodeId);
  const linked = linkedAgentsOf(nodeId);
  const mates = (groupMatesOf(nodeId) ?? []).filter((mate) => !linked?.some((a) => a.nodeId === mate.nodeId));
  const known = [...(linked ?? []), ...mates];
  const peers = missionPeers(nodeId).filter((id) => id !== nodeId && !known.some((a) => a.nodeId === id) && terminalOf(nodesStore.getState().nodes[id]));
  if (linked === null && peers.length === 0) return null;
  return [...known, ...peers.map((id) => ({ nodeId: id, name: nameOf(id), outgoing: false }))];
}

/**
 * The agents the user wired to the Fleet `fleetId`, directly or through a group (`linkedTeamAgents`), but for its mission's
 * team, which the mission's own tools reach (`describeMission` leaves them out of its linked agents too). Null when its
 * canvas was never read.
 */
function wiredTo(fleetId: string): LinkedAgent[] | null {
  if (!canvasKnown(fleetId)) return null;
  const team = new Set((missionOf(nodesStore.getState().nodes[fleetId])?.members ?? []).map((m) => m.nodeId));
  return linkedTeamAgents(fleetId)
    .filter((a) => !team.has(a.nodeId))
    .map((a) => ({ nodeId: a.nodeId, name: a.name, outgoing: true }));
}

/** An agent of another canvas, linked: named by the link's id, and kept apart from every path that acts on one's own canvas. */
interface FarAgent {
  nodeId: string;
  name: string;
  far: SeenLink;
}

const farAgents = (nodeId: string): FarAgent[] => elsewhereOf(nodeId).map((far) => ({ nodeId: far.link.id, name: endName(far.peer), far }));

/** The linked agent `raw` names, by id or by name; else why none. */
function linkedNamed(nodeId: string, raw: unknown): LinkedAgent | FarAgent | string {
  const l = t().links;
  const here = reachable(nodeId);
  const there = farAgents(nodeId);
  if (here === null && there.length === 0) return l.noCanvas;
  const linked: (LinkedAgent | FarAgent)[] = [...(here ?? []), ...there];
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return l.whom;
  const fleet = isFleet(nodeId);
  if (linked.length === 0) return fleet ? l.noneFleet : l.none;
  const byId = linked.find((a) => a.nodeId === name);
  if (byId) return byId;
  const found = linked.filter((a) => sameName(a.name, name));
  if (found.length > 1) return l.ambiguous(name, found.map((a) => a.nodeId).join(", "));
  const names = linked.map((a) => a.name).join(", ");
  return found[0] ?? (fleet ? l.notLinkedFleet(name, names) : l.notLinked(name, names));
}

/**
 * A linked agent stopped that a message from `callerId` starts again (`wakeable`), not one starting already, nor one
 * resting on its report: that one says its report, as its pill does.
 */
const asleepFor = (peerId: string, callerId: string) =>
  !isRunning(peerId) && wakingUp(peerId) === undefined && wakeable(peerId, callerId) && !terminalOf(nodesStore.getState().nodes[peerId])?.lastReport;

function listLinked(nodeId: string): ToolResult {
  const there = elsewhereOf(nodeId);
  const linked = reachable(nodeId) ?? (there.length > 0 ? [] : null);
  if (linked === null) return refused(t().links.noCanvas);
  // The Fleet the user wired it to is listed too, relation "fleet": message_agent reaches it, hand_off hands it a task.
  const fleets = fleetPeers(nodeId);
  // Its group and the boards wired to it, a part of their own: the first part stays the list it always was.
  const group = isFleet(nodeId) ? null : groupStateOf(nodeId);
  const withGroup = (answer: ToolResult): ToolResult => (group ? { ...answer, content: [...answer.content, { type: "text", text: group }] } : answer);
  if (linked.length === 0 && fleets.length === 0 && there.length === 0) return withGroup(said(isFleet(nodeId) ? t().links.noneFleet : t().links.none));
  return withGroup(
    said(
      JSON.stringify(
        [
          // One dummyPlane put to sleep reads "asleep": a message wakes it, where "stopped" refuses one.
          ...linked.map((a) => ({ name: a.name, id: a.nodeId, state: asleepFor(a.nodeId, nodeId) ? "asleep" : outAgentState(agentState(a.nodeId)), relation: relationOf(nodeId, a) })),
          ...fleets.map(({ name, id, state, relation }) => ({ name, id, state, relation })),
          ...there.map(listedElsewhere),
        ],
        null,
        2,
      ),
    ),
  );
}

/**
 * A message to the caller's own sub-agent that reported is new work for it: its terminal, and the duplicate guard,
 * say that work, not the task it finished. Its task becomes the message, kept as spawn_agent keeps one; the title
 * given becomes its title, else its title stays but no longer says what it does (`staleTitle`). Null for any other
 * message: a peer's, or one to a sub-agent still on its task.
 */
function newWork(nodeId: string, peerId: string, text: string, rawTitle: unknown): Partial<TerminalPayload> | null {
  const peer = terminalOf(nodesStore.getState().nodes[peerId]);
  if (!peer || peer.spawnedBy !== nodeId || !peer.lastReport) return null;
  const title = typeof rawTitle === "string" ? clip(oneLine(rawTitle), MAX_TITLE) : "";
  return { task: cutWhole(text, MAX_STORED_TASK), ...(title ? { title, staleTitle: undefined } : { staleTitle: true }) };
}

function messageLinked(nodeId: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> {
  const l = t().links;
  const peer = linkedNamed(nodeId, args.agent);
  if (typeof peer === "string") {
    // Not an agent: the Fleet that commands the caller, then; any other name is refused as before.
    const fleetId = fleetNamed(nodeId, args.agent);
    return fleetId ? messageFleet(nodeId, fleetId, args.text) : refused(peer);
  }
  if ("far" in peer) return messageElsewhere(nodeId, peer.far, args);
  const text = typeof args.text === "string" ? oneLine(args.text) : "";
  if (!text) return refused(l.nothingToSend);
  // A finished agent dummyPlane stopped to free its memory, or starting again already: the message waits for its
  // session, typed earlier it would land in its shell (`@/agents/finishedStop`).
  const starting = wakingUp(peer.nodeId) !== undefined;
  const asleep = starting || wakeable(peer.nodeId, nodeId);
  if (!asleep && !isRunning(peer.nodeId)) return refused(l.stopped(peer.name));
  // A sub-agent just spawned runs its shell before its Claude: the line would run there as a command.
  if (!asleep && isLaunching(peer.nodeId)) return refused(l.starting(peer.name));
  // The card this work is for: checked before anything is sent.
  const card = isFleet(nodeId) ? undefined : cardToCarry(nodeId, args.card, peer.nodeId);
  if (typeof card === "string") return refused(card);
  // Before the message is typed: typing it clears the report that says its last task is done (`onNewWork`).
  const work = newWork(nodeId, peer.nodeId, text, args.title);
  const reported = terminalOf(nodesStore.getState().nodes[peer.nodeId])?.lastReport;
  // A line typed into a sub-agent that reported, whoever sends it, is new work (`onNewWork` clears its report), and
  // its stopped session started again works too: either takes a seat it holds none of now, with no spawn_agent's cap
  // check in front of it. It is read from its saved report (`hasReported`), not from who sends: after an app restart
  // a peer's line is as much work as its parent's. Past the cap, the one refused is told who holds the seats. A
  // message to an agent still at work takes none and goes through whatever the cap; so does a second message to one
  // already starting again, whose seat the first one took. A mission's team agent has Max active agents, not this cap.
  const takesSeat = isCapped(peer.nodeId) && !atWork(peer.nodeId) && (hasReported(peer.nodeId) || (asleep && !starting));
  if (takesSeat) {
    const full = fullCap();
    if (full) return refused(l.wakeFull(peer.name, full, whoWaits(nodeId) === "manager" ? "manager" : "agent"));
    // Held from now: its report stands until the message is typed, and a session starts again slowly.
    holdWake(peer.nodeId);
    // Its report freed its seat for the app's run; working again, it takes one.
    unmarkReported(peer.nodeId);
  }
  if (work) nodesStore.getState().update(peer.nodeId, work);
  // The board follows at once, as a spawn's does: the card named is the agent's, or the one its report moved comes back.
  // card "" says the new work is no card's.
  const cards = card
    ? handCard(nodeId, peer.nodeId, card)
    : args.card === "" || isFleet(nodeId)
      ? undefined
      : (carryNamed(nodeId, peer.nodeId) ?? (work && reported ? reopenCards(nodeId, peer.nodeId, reported.status, work.title !== undefined) : undefined));
  const answered = (answer: string) => said([answer, cards?.note].filter(Boolean).join(" "));
  /** What became of the message in a chat, told by its line (`chatLine`). */
  let became: Promise<LineOutcome | undefined> = Promise.resolve(undefined);
  const send = () => {
    // A Manager answers its team with write: it has no message_agent.
    const line = isManagerNode(peer.nodeId) ? l.toManager : isFleet(nodeId) ? l.fromFleet : l.message;
    const words = line(nameOf(nodeId), card ? `${text}${messages(editMessages).carry.withMessage(card.title)}` : text);
    if (isEngineNode(peer.nodeId)) became = new Promise((resolve) => notify(peer.nodeId, words, resolve));
    else notify(peer.nodeId, words);
    // Its Claude session, named after its title at its launch (`-n`), takes the new one: the name other sessions see.
    // After the message, in line with it: whatever the command leaves on screen can never swallow the work itself,
    // and `/rename` runs at once even while Claude works on it.
    if (work?.title && terminalOf(nodesStore.getState().nodes[peer.nodeId])?.agent === "claude") sendCommand(peer.nodeId, `/rename ${work.title}`);
  };
  if (asleep) {
    // Answered now: its session may take longer to open than the call may last.
    const woken = wakingUp(peer.nodeId) ?? wakeFinished(peer.nodeId, () => notify(nodeId, l.wakeSlow(peer.name)));
    void woken.then((ready) => {
      if (ready) return send();
      // It never started: the seat the message held is free again, and the card is not its to carry.
      releaseWake(peer.nodeId);
      cards?.takeBack();
      notify(nodeId, l.notWoken(peer.name));
    });
    talk(nodeId, peer.nodeId);
    return answered(l.waking(peer.name));
  }
  // Read before it goes: the message itself sets a resting chat to work.
  const busy = agentActivityStore.getState().activities[peer.nodeId]?.activity === "working";
  send();
  // The message draws its wire when none joins them yet, and the light runs along it from the sender.
  talk(nodeId, peer.nodeId);
  const waiting = agentActivityStore.getState().activities[peer.nodeId]?.activity === "waiting";
  if (waiting) return answered(l.held(peer.name));
  if (!isEngineNode(peer.nodeId)) return answered(l.sent(peer.name));
  // A chat's answer says truly what became of the message, as far as that wait tells.
  const late = new Promise<undefined>((resolve) => setTimeout(resolve, busy ? TOLD_WITHIN_MS : SENT_WITHIN_MS, undefined));
  return Promise.race([became, late]).then((outcome) => {
    if (outcome === "handed") return answered(l.handed(peer.name));
    if (outcome === "held") return answered(l.stoppedHeld(peer.name));
    if (outcome === "sent") return answered(l.sent(peer.name));
    // Still waiting for its step: if its turn is stopped first, the sender hears it then.
    void became.then((later) => later === "held" && notify(nodeId, l.heldLater(peer.name)));
    return answered(busy ? l.onItsWay(peer.name) : l.leaving(peer.name));
  });
}

/**
 * How long message_agent waits to say what became of a message to a chat at work. The message is in the chat's mailbox
 * already, and is read at its next step whatever is answered: a longer wait only held the sender (of 58 such calls on
 * 2026-12-25, 48 waited 5 s for nothing).
 */
export const TOLD_WITHIN_MS = 500;
/** The same for a chat at rest, which is sent it at once: that takes half a second, more when its agent has to start. */
export const SENT_WITHIN_MS = 5000;

function readLinked(nodeId: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> {
  const peer = linkedNamed(nodeId, args.agent);
  // The Fleet that commands the caller is listed, but its screen is the user's: message_agent and hand_off reach it.
  if (typeof peer === "string") return refused(fleetNamed(nodeId, args.agent) ? t().handOff.fleetNotRead : peer);
  if ("far" in peer) return readElsewhere(peer.far);
  // As the fleet's read_output reads a mission agent.
  const lines = typeof args.lines === "number" ? Math.min(200, Math.max(1, Math.floor(args.lines))) : 50;
  return onScreen(agentScreen(peer.nodeId, lines, t().chat.unread), (text) => said(text || t().links.emptyTerminal));
}

/** One call of a linked agent's tools, by name; null when `name` is none of them. */
export function linkTool(nodeId: string, name: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> | null {
  switch (name) {
    case "linked_agents":
      return listLinked(nodeId);
    case "message_agent":
      return messageLinked(nodeId, args);
    case "read_agent":
      return readLinked(nodeId, args);
    case "link_agent":
      return linkAgentTool(nodeId, args);
    default:
      return null;
  }
}
