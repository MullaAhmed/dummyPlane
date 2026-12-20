import { useEffect, useMemo } from "react";
import { AGENTS } from "@/agents/catalog";
import { stateWords } from "@/agents/messages";
import { openChat } from "@/engine/chatSession";
import { heldBy } from "@/kanban/carriedCards";
import { DOT_OF_TONE } from "@/nodes/terminal/StatusDot";
import type { TerminalPayload } from "@/nodes/types";
import { useLaneOccupied } from "@/shell/lane";
import { FLOAT_INSET, LANE_TOP, workArea } from "@/shell/layout";
import { terminalOf, useNodes } from "@/store/nodes";
import { useWorkspaces } from "@/store/workspaces";
import { ChatView, type ChatDetails } from "./ChatView";
import { chatsOf, shownChat, showOnCanvas, useChatView } from "./chatViewStore";
import { chatWord } from "./chatWord";
import { useChatActions, useChatShown } from "./useChatShown";

/**
 * The chat view of the workspace on screen, in the work area, over its canvas: under the bar, beside the rail and the
 * Agents panel. The canvas stays mounted under it, so its terminals and its place are as they were on the way back.
 */
export function ChatWorkspace() {
  const workspaceId = useWorkspaces((s) => s.activeId);
  const asked = useChatView((s) => s.nodeId);
  const nodes = useNodes((s) => s.nodes);
  const isClosed = useNodes((s) => s.isClosed);
  const nodeId = useMemo(() => shownChat(asked, chatsOf(nodes, workspaceId).filter((id) => !isClosed(id))), [asked, nodes, workspaceId, isClosed]);
  const payload = nodeId === null ? null : terminalOf(nodes[nodeId]);
  const place = workArea(useLaneOccupied());
  if (nodeId === null || !payload) return null;
  return (
    <div className="absolute z-20" style={{ top: LANE_TOP, bottom: FLOAT_INSET, left: FLOAT_INSET, right: place.right }}>
      <OpenChat key={nodeId} nodeId={nodeId} payload={payload} />
    </div>
  );
}

function OpenChat({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const shown = useChatShown(nodeId, payload.name || AGENTS[payload.agent].label, payload);
  const actions = useChatActions(nodeId, payload);
  const details = useDetails(nodeId, payload);
  // Safe beside the card's own call: the chat is opened once (`@/engine/chatSession`).
  useEffect(() => openChat(nodeId, payload), [nodeId, payload]);
  const word = chatWord(shown);
  return <ChatView agent={payload.agent} state={{ dot: DOT_OF_TONE[word.tone], label: word.label }} folder={payload.cwd} shown={shown} actions={actions} details={details} onShowOnCanvas={() => showOnCanvas(nodeId)} />;
}

/** What the agent said of its work, with the tools every agent has: its steps, the card it holds, its last report. */
function useDetails(nodeId: string, payload: TerminalPayload): ChatDetails {
  const nodes = useNodes((s) => s.nodes);
  return useMemo(() => {
    const held = heldBy(nodeId)[0];
    const board = held && nodes[held.boardId];
    const report = payload.lastReport;
    return {
      steps: payload.steps ?? [],
      ...(board?.kind === "kanban"
        ? { card: { title: held.card.title, board: board.payload.title ?? "", column: board.payload.columns.find((column) => column.cardIds.includes(held.card.id))?.title ?? "" } }
        : {}),
      ...(report?.summary ? { report: { word: stateWords[report.status], summary: report.summary } } : {}),
    };
  }, [nodeId, nodes, payload]);
}
