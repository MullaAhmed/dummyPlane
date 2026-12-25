import { effectivePermission } from "@/agents/spawn";
import { ceilingOf } from "@/engine/chatMode";
import { conversations, openConversation, type Conversation, type ConversationTarget } from "@/engine/conversations";
import { connected } from "@/engine/sessions";
import { t3HomeState } from "@/ipc/links";
import { showHomeThread } from "@/links/homeThread";
import { ownerOf } from "@/links/resolve";
import { parseLink } from "@/links/t3Link";
import { MODE_OF_PERMISSION } from "@/engine/launchChat";
import { messages } from "@/i18n";
import type { ChatMode } from "@/nodes/types";
import { sceneAccess } from "@/agents/sceneAccess";
import { nodesStore, terminalOf } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { conversationMessages } from "./conversationMessages";
import { agentMessages } from "./messages";

/*
 * open_conversation: an agent finds an existing conversation and opens it beside itself (`@/engine/conversations`).
 * An agent's only: a Fleet and a Manager have their team.
 */

const t = () => messages(conversationMessages);

export function openConversationSpec() {
  const m = t();
  return {
    name: "open_conversation",
    description: m.description,
    inputSchema: {
      type: "object",
      properties: {
        thread: { type: "string", description: m.thread },
        session: { type: "string", description: m.session },
        folder: { type: "string", description: m.folder },
        words: { type: "string", description: m.words },
        link: { type: "string", description: m.link },
      },
    },
  };
}

const day = (at: number) => (at > 0 ? new Date(at).toISOString().slice(0, 10) : "");

function line(conversation: Conversation): string {
  const m = t();
  const where = [conversation.folder, day(conversation.at), conversation.archived ? m.archived : "", conversation.card ? (conversation.card.closed ? m.onClosed(conversation.card.name, conversation.card.closed) : conversation.card.terminal ? m.inTerminal(conversation.card.name) : m.onCard(conversation.card.name)) : ""].filter(Boolean).join(", ");
  const tail = where ? ` (${where})` : "";
  return conversation.kind === "chat" ? m.chatLine(conversation.id, conversation.title, tail) : m.sessionLine(conversation.id, conversation.title, tail);
}

/** The loosest mode the agent `nodeId` may open a conversation in: its own. */
async function ceilingOfAgent(nodeId: string): Promise<ChatMode> {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload) return "asks";
  if (payload.engine) return ceilingOf(nodeId);
  const permission = await effectivePermission(nodeId, payload);
  return permission ? MODE_OF_PERMISSION[permission] : "auto";
}

/** Right of the agent, at its height: the card finds the free spot nearest it. */
function besideOf(workspaceId: string, nodeId: string) {
  const element = sceneAccess(workspaceId)?.elements().find((e) => e.id === nodeId && !e.isDeleted);
  if (!element) return { x: 0, y: 0 };
  return { x: element.x + element.width * 1.5 + 60, y: element.y + element.height / 2 };
}

export async function openConversationTool(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = t();
  const given: Partial<Record<"thread" | "session" | "folder" | "words" | "link", string>> = {};
  for (const arg of ["thread", "session", "folder", "words", "link"] as const) {
    const value = args[arg];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return refused(m.notText(arg));
    if (value.trim()) given[arg] = value.trim();
  }
  if ([given.thread, given.session, given.link].filter(Boolean).length > 1) return refused(m.both);
  // A link names a thread: only one of this engine's is opened, by the same path as its id (never above the agent's mode).
  if (given.link) {
    const ref = parseLink(given.link);
    if (!ref) return refused(m.notALink);
    const connection = await connected(20_000).catch(() => null);
    if (!connection) return refused(m.noEngine);
    const owner = await ownerOf(ref, connection);
    // The person's own T3 Code: shown to them read only, once they connected it; continuing it is theirs alone.
    if (owner === "t3-home") {
      const workspaceId = nodesStore.getState().nodes[nodeId]?.workspaceId;
      if (!workspaceId || !(await t3HomeState().catch(() => null))?.connected) return refused(m.homeLink);
      await showHomeThread(ref, workspaceId);
      return said(m.homeShown);
    }
    if (owner === "unknown") return refused(m.unknownLink);
    given.thread = ref.threadId;
  }
  const record = nodesStore.getState().nodes[nodeId];
  const own = terminalOf(record);
  if (!own) return refused(messages(agentMessages).router.gone);
  try {
    if (!given.thread && !given.session) {
      // Its own folder's by default: another project's conversations are read only when it names that folder.
      const found = await conversations({ words: given.words, folder: given.folder ?? own.cwd, limit: 15 });
      return said(found.length === 0 ? m.none : found.map(line).join("\n"));
    }
    const target: ConversationTarget = given.thread ? { thread: given.thread } : { session: given.session! };
    const opened = await openConversation(target, { workspaceId: record!.workspaceId, center: besideOf(record!.workspaceId, nodeId), by: nodeId, ceiling: await ceilingOfAgent(nodeId) });
    if (!opened.ok) return refused(m.notOpened(opened.why));
    const name = terminalOf(nodesStore.getState().nodes[opened.nodeId])?.name ?? "";
    return said(opened.already ? m.already(name) : m.opened(name));
  } catch (error) {
    return refused(m.notOpened(error instanceof Error ? error.message : String(error)));
  }
}
