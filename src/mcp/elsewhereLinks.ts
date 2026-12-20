import { endName, linkSelfElsewhere, linkStands, whereInWords } from "@/agents/elsewhere/link";
import { elsewhereLinksStore, endOf, linkBetween, noteElsewhereMessage, seenFrom, type SeenLink } from "@/agents/elsewhere/links";
import { hearsMessages, linkableElsewhere, placeOf, standingOf } from "@/agents/elsewhere/standing";
import { wakeFinished, wakingUp } from "@/agents/finishedStop";
import { linkedName } from "@/agents/linkNotices";
import { messages } from "@/i18n";
import { notify } from "@/mission/events";
import { oneLine } from "@/mission/mission";
import { agentState } from "@/mission/store";
import { agentActivityStore } from "@/store/agentActivity";
import { isManagerNode } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { agentMessages } from "./messages";
import { outAgentState } from "./protocol";

/**
 * The linked agents' tools between two canvases, two tabs of a project or two projects (`@/agents/elsewhere`): an agent
 * lists the other, and the two exchange messages, either way round. Nothing else goes over such a link: no card, no new
 * task for a sub-agent that reported, no seat, no reading of the other's terminal. The other is named by its name or by
 * the link's id, never by its node's: read_node would read its terminal by that one.
 */

const t = () => messages(agentMessages).elsewhere;

const whereOf = (seen: SeenLink) => whereInWords(placeOf(seen.peer, seen.own));

/** The agents of other canvases linked to `nodeId`, in the order they were linked. */
export const elsewhereOf = (nodeId: string): SeenLink[] => seenFrom(nodeId);

/** As linked_agents lists one. */
export function listedElsewhere(seen: SeenLink) {
  const standing = standingOf(seen.peer, seen.own);
  const place = placeOf(seen.peer, seen.own);
  const state = standing === "live" ? outAgentState(agentState(seen.peer.nodeId)) : t().states[standing];
  return { name: endName(seen.peer), id: seen.link.id, state, relation: "elsewhere", ...(place.name ? { [place.kind]: place.name } : {}) };
}

/** read_agent of one: its terminal is its own canvas's. */
export const readElsewhere = (seen: SeenLink): ToolResult => refused(t().messagesOnly(endName(seen.peer), whereOf(seen)));

/** Why a message does not reach it now; null when it does. */
function unheard(seen: SeenLink): string | null {
  const standing = standingOf(seen.peer, seen.own);
  if (hearsMessages(standing)) return null;
  const l = t();
  const name = endName(seen.peer);
  if (standing === "projectClosed") return l.projectClosed(name, placeOf(seen.peer, seen.own).name);
  if (standing === "starting" || standing === "closed" || standing === "projectGone") return l[standing](name);
  return l[standing as "reported" | "resting" | "stopped" | "tabClosed"](name, whereOf(seen));
}

/**
 * message_agent to one: typed into its terminal, or handed to its chat, by the same queue as any line (`notify`), with
 * the sender's project in it. One that sleeps wakes for it, as on one canvas, but for a sub-agent, which would take a seat.
 */
export function messageElsewhere(nodeId: string, seen: SeenLink, args: Record<string, unknown>): ToolResult {
  const l = t();
  const links = messages(agentMessages).links;
  const name = endName(seen.peer);
  const peerId = seen.peer.nodeId;
  const text = typeof args.text === "string" ? oneLine(args.text) : "";
  if (!text) return refused(links.nothingToSend);
  if (typeof args.card === "string" && args.card.trim() !== "") return refused(l.noCard(name, whereOf(seen)));
  const why = unheard(seen);
  if (why) return refused(why);
  const send = () => {
    // As the other end reads it: where the sender is, from there.
    notify(peerId, l.message(linkedName(nodeId), whereInWords(placeOf(seen.own, seen.peer)), text));
    noteElsewhereMessage(seen.link.id, nodeId, text);
  };
  if (standingOf(seen.peer, seen.own) === "asleep") {
    const woken = wakingUp(peerId) ?? wakeFinished(peerId, () => notify(nodeId, links.wakeSlow(name)));
    void woken.then((ready) => {
      // Unlinked meanwhile: nothing goes over a link the user took away.
      if (ready && linkStands(seen.link.id)) send();
      else if (!ready) notify(nodeId, links.notWoken(name));
    });
    return said(links.waking(name));
  }
  send();
  return said(agentActivityStore.getState().activities[peerId]?.activity === "waiting" ? links.held(name) : links.sent(name));
}

/**
 * link_agent to an agent of another canvas: `found`, the nodes there that answer to `raw`, one when it was named by its
 * id or its link. By a name, only one that takes a message now counts, and only when it is the one so named.
 */
export function linkAgentElsewhere(callerId: string, raw: string, found: readonly string[]): ToolResult {
  const l = t();
  const able = found.filter(linkableElsewhere);
  if (able.length > 1) return refused(l.several(raw, able.length));
  const peerId = able[0] ?? found[0];
  const name = linkedName(peerId);
  const standing = linkBetween(callerId, peerId);
  if (standing) return said(l.already(name, whereOf(seenFrom(callerId, [standing])[0])));
  if (isManagerNode(peerId)) return refused(l.manager(name));
  if (able.length === 0 && found.length > 1) return refused(l.several(raw, found.length));
  const [own, peer] = [endOf(callerId), endOf(peerId)];
  const made = able.length > 0 ? linkSelfElsewhere(callerId, peerId) : null;
  if (!made) return refused(able.length > 0 && !elsewhereLinksStore.getState().loaded ? l.notRead : l.notNow(name, own && peer ? whereInWords(placeOf(peer, own)) : l.project("")));
  return said(l.linked(name, whereOf(seenFrom(callerId, [made.link])[0]), made.told));
}
