import { agentChanged } from "@/agents/agentChanges";
import { linkedName, tellLinkedElsewhere } from "@/agents/linkNotices";
import { messages } from "@/i18n";
import { editMessages } from "@/mcp/editMessages";
import { agentMessages } from "@/mcp/messages";
import { AGENTS } from "@/agents/catalog";
import { addElsewhereLink, elsewhereLinksStore, removeElsewhereLink, seenFrom, type ElsewhereLink, type LinkEnd } from "./links";
import { placeOf, type Place } from "./standing";

/** An end's name, its CLI's when it has none. */
export const endName = (end: LinkEnd): string => end.name || AGENTS[end.agent].label;

/** Where an end is, inside a sentence told to an agent: `the project "web"`, `the tab "Review" of your project`. */
export function whereInWords({ kind, name }: Place): string {
  const t = messages(agentMessages).elsewhere;
  return kind === "tab" ? t.tab(name) : t.project(name);
}

/** Tells `nodeId` of the link it now has; whether it was told (an agent that takes no line now reads it in linked_agents). */
function tellEnd(link: ElsewhereLink, nodeId: string, by: "user" | "agent"): boolean {
  const seen = seenFrom(nodeId, [link])[0];
  return tellLinkedElsewhere(nodeId, { name: endName(seen.peer), id: link.id, where: whereInWords(placeOf(seen.peer, seen.own)) }, by);
}

/**
 * The user links the agent `fromId` to `toId`, on another canvas ("+ Link"): each is told, and a card stands for the
 * other beside each, the one here brought into view. Null when nothing was made (`addElsewhereLink`).
 */
export function linkElsewhere(fromId: string, toId: string): ElsewhereLink | null {
  const link = addElsewhereLink(fromId, toId);
  if (!link) return null;
  elsewhereLinksStore.setState({ fresh: link.id });
  for (const id of [fromId, toId]) tellEnd(link, id, "user");
  return link;
}

/** The agent `callerId` links itself to `peerId` (link_agent): the user is told, with an Undo, and the peer in a line. */
export function linkSelfElsewhere(callerId: string, peerId: string): { link: ElsewhereLink; told: boolean } | null {
  const link = addElsewhereLink(callerId, peerId);
  if (!link) return null;
  const { own, peer } = seenFrom(callerId, [link])[0];
  agentChanged({
    agentId: callerId,
    workspaceId: own.workspaceId,
    nodeId: callerId,
    text: messages(editMessages).change.agentLinkedElsewhere(linkedName(callerId), endName(peer), placeOf(peer, own).name),
    undo: () => {
      removeElsewhereLink(link.id);
      return { done: true };
    },
  });
  return { link, told: tellEnd(link, peerId, "agent") };
}

/** Whether a saved link still stands, by its id. */
export const linkStands = (id: string): boolean => elsewhereLinksStore.getState().links.some((link) => link.id === id);
