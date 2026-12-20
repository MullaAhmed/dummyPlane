import { useEffect, useMemo, useRef } from "react";
import { AGENTS } from "@/agents/catalog";
import { stateWords } from "@/agents/messages";
import { terminalOfElement } from "@/canvas/keyboardFocus";
import { openChat } from "@/engine/chatSession";
import { isEngineNode } from "@/engine/nodes";
import { heldBy } from "@/kanban/carriedCards";
import { DOT_OF_TONE } from "@/nodes/terminal/StatusDot";
import type { TerminalPayload } from "@/nodes/types";
import { useLaneOccupied } from "@/shell/lane";
import { FLOAT_INSET, LANE_TOP, workArea } from "@/shell/layout";
import { terminalOf, useNodes } from "@/store/nodes";
import { ChatView, type ChatDetails } from "./ChatView";
import { closeChatView, openChatView, showOnCanvas, useChatView } from "./chatViewStore";
import { chatWord } from "./chatWord";
import { useChatActions, useChatShown } from "./useChatShown";

/**
 * The chat view of the workspace on screen (`useChatOnScreen`), in the work area: under the bar, beside the rail and the
 * Agents panel. The canvas stays mounted and unseen under it (ProjectView), so its terminals and its place are as they
 * were on the way back; what surrounds the view takes the pointer, so that nothing unseen is clicked.
 */
export function ChatWorkspace({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const place = workArea(useLaneOccupied());

  // What gives the canvas the keyboard (Ctrl+Tab, Go to, a row of the Agents panel) goes to an agent: to its chat here
  // when it has one, else to the canvas, as nothing could be worked on under the view. The floating Settings page has
  // the same rule (src/settings/SettingsPage.tsx). Not Excalidraw focusing its own container, which it does by itself.
  useEffect(() => {
    const onFocusIn = ({ target }: FocusEvent) => {
      if (!(target instanceof Element) || !target.closest("[data-canvas-view]") || target.matches(".excalidraw")) return;
      const agent = terminalOfElement(target);
      if (agent !== null && isEngineNode(agent)) openChatView(agent);
      else closeChatView();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);

  if (!payload) return null;
  return (
    <div className="absolute inset-0 z-20" style={{ paddingTop: LANE_TOP, paddingBottom: FLOAT_INSET, paddingLeft: FLOAT_INSET, paddingRight: place.right }}>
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
  // Asked for, it takes the keyboard: the message field, as a terminal gone to does.
  const field = useRef<HTMLTextAreaElement>(null);
  const asked = useChatView((s) => s.asked);
  useEffect(() => field.current?.focus(), [asked]);
  const word = chatWord(shown);
  return <ChatView agent={payload.agent} state={{ dot: DOT_OF_TONE[word.tone], label: word.label }} folder={payload.cwd} shown={shown} actions={actions} details={details} fieldRef={field} onShowOnCanvas={() => showOnCanvas(nodeId)} />;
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
