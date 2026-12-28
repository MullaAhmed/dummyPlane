import { useEffect, useRef } from "react";
import { toastError } from "@/lib/errorToast";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import { useEntrance } from "@/canvas/entranceSignal";
import { duplicateTerminal, requestClose } from "@/agents/terminals";
import { cn } from "@/lib/utils";
import { useActivity } from "@/store/agentActivity";
import { terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { AgentFoot, hasAgentFoot } from "./AgentFoot";
import { ArrivalFlash } from "./ArrivalFlash";
import { BootCard } from "./BootCard";
import { useChatSize } from "./chatSize";
import { SwitchCard } from "./SwitchCard";
import { ChatVeil } from "./ChatVeil";
import { frameStyle, NODE_FRAME, TERMINAL_BODY } from "./frame";
import { MinimizedCard } from "./MinimizedCard";
import { MissingNode } from "./MissingNode";
import { ResumeCard } from "./ResumeCard";
import { UnheardCard } from "./UnheardCard";
import { TerminalHeader } from "./TerminalHeader";
import { useIsDocked } from "./dockedTerminal";
import { useTerminalHost } from "./useTerminalHost";
import { layoutTerminal, xtermOf } from "./registry";
import { keepTerminalWheel } from "./terminalWheel";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { WithoutBand } from "@/nodes/without/WithoutLine";
import { ChatNode, MinimizedChat } from "./ChatNode";

export function TerminalNode({ nodeId }: { nodeId: string }) {
  const chat = useNodes((s) => terminalOf(s.nodes[nodeId])?.engine !== undefined);
  // A chat run by the engine is drawn as its conversation: no xterm is made for it, so no PTY ever starts (`useTerminalHost`).
  return chat ? <ChatTerminal nodeId={nodeId} /> : <XtermNode nodeId={nodeId} />;
}

function ChatTerminal({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const t = useMessages(nodesMessages).terminal;
  if (!payload) return <MissingNode text={t.notFound} />;
  return payload.minimized ? <MinimizedChat nodeId={nodeId} payload={payload} /> : <ChatNode nodeId={nodeId} payload={payload} />;
}

/** A terminal with its process: the xterm, its header and foot, its cards. */
function XtermNode({ nodeId }: { nodeId: string }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const workspaceId = useNodes((s) => s.nodes[nodeId]?.workspaceId);
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const hostRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hasPayload = payload !== undefined;
  const minimized = payload?.minimized === true;
  const foot = payload !== undefined && hasAgentFoot(payload.agent);
  const t = useMessages(nodesMessages).terminal;
  // A go-ahead's Manager or team agent comes in once (canvas/entranceSignal.ts).
  const entering = useEntrance(nodeId);

  // Minimized, its xterm stays mounted under the card, hidden (a hidden host is never laid out): its process goes on.
  // Shown under a chat, its one screen is there: mounted here again once it is let go.
  const docked = useIsDocked(nodeId);
  useTerminalHost(nodeId, hostRef, hasPayload && !docked);

  // Minimized or folded it has a card's size, and is left at it.
  useChatSize(nodeId);

  // Expanded again: its grid takes the size back once, a frame later, when the host has it.
  const wasMinimized = useRef(minimized);
  useEffect(() => {
    const expanded = wasMinimized.current && !minimized;
    wasMinimized.current = minimized;
    if (!expanded) return;
    const frame = requestAnimationFrame(() => {
      if (hostRef.current) layoutTerminal(nodeId, hostRef.current, canvasStore.getState().view.zoom);
    });
    return () => cancelAnimationFrame(frame);
  }, [nodeId, minimized]);

  // Excalidraw would pan the canvas on a wheel over this terminal (terminalWheel.ts). Only over its
  // body, as a Fleet's: the foot's field keeps its own wheel, and a minimized card's hidden body takes none.
  useEffect(() => {
    const body = bodyRef.current;
    const canvas = body?.closest<HTMLElement>(".excalidraw");
    if (!body || !canvas) return;
    return keepTerminalWheel(body, canvas, () => xtermOf(nodeId));
  }, [nodeId, hasPayload]);

  if (!payload) {
    return <MissingNode text={t.notFound} />;
  }

  const waiting = status.state === "running" && activity?.activity === "waiting";
  return (
    <div
      data-terminal={nodeId}
      className={cn(NODE_FRAME, "bg-dp-terminal", entering !== null && "dp-enter")}
      style={entering !== null ? { ...frameStyle(selected, waiting, payload?.decider === true), animationDelay: `${entering}ms` } : frameStyle(selected, waiting, payload?.decider === true)}
    >
      {minimized ? (
        <MinimizedCard nodeId={nodeId} payload={payload} status={status} activity={activity} />
      ) : (
        <TerminalHeader
          nodeId={nodeId}
          payload={payload}
          status={status}
          activity={activity}
          showStatus={!foot}
          onDuplicate={
            workspaceId
              ? () => void duplicateTerminal(workspaceId, nodeId).catch((error: unknown) => toastError(t.duplicateFailed, { error }))
              : undefined
          }
          onClose={() => requestClose(nodeId)}
        />
      )}
      {/* The padding sits on a wrapper (TERMINAL_BODY says why). */}
      {/* data-terminal-body: the glass paints the terminal's ground here, its frame left clear (index.css). */}
      <div ref={bodyRef} data-terminal-body="" className={cn(TERMINAL_BODY, minimized && "hidden")}>
        <div ref={hostRef} className="relative h-full w-full overflow-hidden" />
        <ResumeCard nodeId={nodeId} payload={payload} status={status} left={activity?.left} />
        {/* A chat just turned into its terminal view: its conversation over the terminal until the CLI's prompt is up. */}
        <ChatVeil nodeId={nodeId} payload={payload} />
        <BootCard nodeId={nodeId} agent={payload.agent} />
        <SwitchCard nodeId={nodeId} />
        <UnheardCard nodeId={nodeId} className="absolute inset-x-3 top-3 z-10" />
      </div>
      {/* Under the body, which gives up its height to them: the host's ResizeObserver fits the grid again. */}
      {!minimized && <WithoutBand payload={payload} running={status.state === "running"} />}
      {foot && !minimized && <AgentFoot nodeId={nodeId} payload={payload} status={status} activity={activity} />}
      <ArrivalFlash nodeId={nodeId} />
    </div>
  );
}
