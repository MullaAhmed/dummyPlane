import { Figures } from "@/components/Figures";
import { useEffect, useRef, useState } from "react";
import { Network, X } from "lucide-react";
import { useCanvas } from "@/canvas/canvasStore";
import { useUiRequest } from "@/commands/uiRequests";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { RemoteButton } from "@/agents/RemoteButton";
import { newFleetSession, renameFleet, requestCloseFleet } from "@/fleet/fleets";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { clockText } from "@/mission/mission";
import { MissionPanel } from "@/mission/MissionPanel";
import { useActivity, type AgentActivity } from "@/store/agentActivity";
import { nodesStore, useNodes } from "@/store/nodes";
import { useTerminalStatus, type TerminalStatus } from "@/store/terminalStatus";
import { frameStyle, NODE_FRAME, TERMINAL_BODY } from "../terminal/frame";
import { markForAutostart, xtermOf } from "../terminal/registry";
import { keepTerminalWheel } from "../terminal/terminalWheel";
import { MissingNode } from "../terminal/MissingNode";
import { EditButton } from "../terminal/EditButton";
import { NameField } from "../terminal/NameField";
import { HeaderButton, NodeHeader, NodeHeaderEnd, WIDE_ONLY } from "../terminal/NodeHeader";
import { ResumeCard } from "../terminal/ResumeCard";
import { FleetChatBody } from "./FleetChatBody";
import { FleetMenu } from "./FleetMenu";
import { FleetStatusPill } from "./FleetStatusPill";
import { OvernightRun } from "@/mission/OvernightDialog";
import { keepFieldWheel } from "./keepWheel";
import { useTerminalHost } from "../terminal/useTerminalHost";
import { WithoutBand } from "../without/WithoutLine";
import { ToolsUnavailable } from "./ToolsUnavailable";
import { FleetTypeMark } from "./FleetTypeMark";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";

/** The manager of a team, the Fleet: its Claude session, then its mission. */
export function FleetNode({ nodeId }: { nodeId: string }) {
  const t = useMessages(nodesMessages).fleet;
  const record = useNodes((s) => s.nodes[nodeId]);
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const hostRef = useRef<HTMLDivElement>(null);
  const session = record?.kind === "fleet" ? record.payload.session : undefined;
  const now = useNow(15_000);
  const clock = record?.kind === "fleet" && record.payload.mission ? clockText(record.payload.mission, now) : null;

  useEffect(() => {
    const current = nodesStore.getState().nodes[nodeId];
    // A Fleet of before gets its session when first shown: on Claude a chat, as a new Fleet's.
    if (current?.kind !== "fleet" || current.payload.session) return;
    void newFleetSession(current.payload.name, current.workspaceId).then((session) => {
      const now = nodesStore.getState().nodes[nodeId];
      if (now?.kind !== "fleet" || now.payload.session) return;
      nodesStore.getState().update(nodeId, { session });
      if (!session.engine) markForAutostart(nodeId);
    });
  }, [nodeId]);
  // A Fleet whose session the engine runs draws its chat: no terminal to host.
  const chat = session?.engine !== undefined;
  useTerminalHost(nodeId, hostRef, session !== undefined && !chat);
  const rootRef = useRef<HTMLDivElement>(null);
  const shown = record?.kind === "fleet";
  useEffect(() => (rootRef.current ? keepFieldWheel(rootRef.current) : undefined), [shown]);
  // Over its session, the wheel scrolls the terminal rather than panning the canvas (terminalWheel.ts),
  // like a terminal node; the mission and the field below keep theirs.
  const sessionAreaRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = sessionAreaRef.current;
    const canvas = area?.closest<HTMLElement>(".excalidraw");
    if (!area || !canvas) return;
    return keepTerminalWheel(area, canvas, () => xtermOf(nodeId));
  }, [nodeId, shown]);

  if (record?.kind !== "fleet") {
    return <MissingNode text={t.notFound} />;
  }

  const waiting = status.state === "running" && activity?.activity === "waiting";
  return (
    <div
      ref={rootRef}
      data-fleet={nodeId}
      // The head's colour all the way down, the mission and the field included: they inherit it.
      className={cn(NODE_FRAME, "bg-dp-terminal-head text-dp-text")}
      style={frameStyle(selected, waiting)}
    >
      <FleetHeader
        nodeId={nodeId}
        name={record.payload.name}
        session={session}
        status={status}
        activity={activity}
        clock={clock}
      />
      {session && chat ? (
        <div className={cn(TERMINAL_BODY, "min-h-30")}>
          <FleetChatBody nodeId={nodeId} session={session} />
        </div>
      ) : (
        // data-terminal-body: its session is a terminal's body, on the Fleet's own glass (index.css).
        <div ref={sessionAreaRef} data-terminal-body="" className={cn(TERMINAL_BODY, "min-h-30 bg-dp-terminal")}>
          <div ref={hostRef} className="relative h-full w-full overflow-hidden" />
          {session && <ResumeCard nodeId={nodeId} payload={session} status={status} left={activity?.left} />}
          {status.state === "error" && status.kind === "toolsUnavailable" && <ToolsUnavailable nodeId={nodeId} message={status.message} />}
        </div>
      )}
      <WithoutBand payload={session} running={status.state === "running"} />
      <MissionPanel nodeId={nodeId} />
    </div>
  );
}

/**
 * The Fleet's header, built like a terminal's (../terminal/TerminalHeader.tsx):
 * its icon, its name and its fleet type (none for Generic), where its session
 * stands, Remote Control's state (a Claude Fleet's), Edit, "⋯" for the rest,
 * Close. The clock of its mission joins them from 28rem on.
 */
function FleetHeader(props: {
  nodeId: string;
  name: string;
  session?: TerminalPayload;
  status: TerminalStatus;
  activity?: AgentActivity;
  clock: string | null;
}) {
  const { nodeId, name, session, status, activity, clock } = props;
  const t = useMessages(nodesMessages).fleet;
  const [editing, setEditing] = useState(false);
  // "Rename" of the Fleet's radial menu.
  useUiRequest("renameFleet", (request) => {
    if (request.id !== nodeId) return false;
    setEditing(true);
    return true;
  });

  const running = status.state === "running";
  // Remote Control is Claude Code's alone (`hasRemote`): a Codex Fleet has none. The pill's tint is its own CLI's, as a terminal's.
  const claude = session?.agent === "claude" && !session.engine;
  return (
    <NodeHeader>
      <Network className="size-4 shrink-0 text-dp-accent" />
      <NameField value={name} editing={editing} onEditingChange={setEditing} onCommit={(next) => renameFleet(nodeId, next)} />
      {!editing && <FleetTypeMark nodeId={nodeId} />}
      <NodeHeaderEnd>
        {/* From 28rem of header on, like a terminal's chips. The model router is not here: it is the mission panel's labelled row, and the Edit panel's. */}
        {clock && (
          <div className={cn(WIDE_ONLY, "items-center gap-1")}>
            <span title={t.clockTitle} className="text-dp-text-2">
              <Figures text={clock} />
            </span>
          </div>
        )}
        <FleetStatusPill nodeId={nodeId} status={status} activity={activity} indigo={AGENTS[session?.agent ?? "claude"].tint === INDIGO} labelClassName="@max-xs/head:sr-only" />
        {claude && <RemoteButton nodeId={nodeId} wanted={session.remoteControl === true} running={running} />}
        <EditButton nodeId={nodeId} />
        <FleetMenu nodeId={nodeId} label={t.menu} workspaceId={nodesStore.getState().nodes[nodeId]?.workspaceId ?? null} onRename={() => setEditing(true)} />
        <HeaderButton label={t.close} onClick={() => requestCloseFleet(nodeId)}>
          <X />
        </HeaderButton>
      </NodeHeaderEnd>
      <OvernightRun nodeId={nodeId} />
    </NodeHeader>
  );
}
