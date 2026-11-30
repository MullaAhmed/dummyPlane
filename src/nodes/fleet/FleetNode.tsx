import { useEffect, useRef, useState } from "react";
import { Network, X } from "lucide-react";
import { useCanvas } from "@/canvas/canvasStore";
import { useUiRequest } from "@/commands/uiRequests";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { pauseAll, resumeAll } from "@/agents/broadcast";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { groupHolding } from "@/agents/groupHolding";
import { LeaveGroupItem } from "@/agents/LeaveGroupItem";
import { RemoteButton } from "@/agents/RemoteButton";
import { setRemoteControlAll } from "@/agents/remoteControl";
import { defaultLaunchOptions } from "@/agents/launchAgent";
import { renameFleet, requestCloseFleet } from "@/fleet/fleets";
import { linkedAgents, NO_LINKS } from "@/agents/wires";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { askLeftovers } from "@/mission/leftovers";
import { missionMessages } from "@/mission/messages";
import { clockText } from "@/mission/mission";
import { MissionPanel } from "@/mission/MissionPanel";
import { NodeRouterToggle, RouterMenuItem } from "@/mission/RouterToggle";
import { missionOf } from "@/mission/store";
import { useActivity, type AgentActivity } from "@/store/agentActivity";
import { nodesStore, sessionOf, useNodes, type NodeRecord } from "@/store/nodes";
import { useTerminalStatus, type TerminalStatus } from "@/store/terminalStatus";
import { frameStyle, NODE_FRAME, TERMINAL_BODY } from "../terminal/frame";
import { fleetAgent } from "@/fleet/fleetAgent";
import { fleetSession } from "../terminal/launch";
import { markForAutostart, xtermOf } from "../terminal/registry";
import { keepTerminalWheel } from "../terminal/terminalWheel";
import { MissingNode } from "../terminal/MissingNode";
import { EditButton } from "../terminal/EditButton";
import { NameField } from "../terminal/NameField";
import { HeaderButton, HeaderMenu, keepFocusAfterMenu, NodeHeader, NodeHeaderEnd, WIDE_ONLY } from "../terminal/NodeHeader";
import { noteMessages } from "../note/messages";
import { quickNote } from "../note/quickNote";
import { copyNodeLink } from "../copyLink";
import { ResumeCard } from "../terminal/ResumeCard";
import { StatusPill } from "../terminal/StatusPill";
import { keepFieldWheel } from "./keepWheel";
import { useTerminalHost } from "../terminal/useTerminalHost";
import { ToolsUnavailable } from "./ToolsUnavailable";
import { FleetTypeMark } from "./FleetTypeMark";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";

/** The manager of a team, the Fleet: its Claude session, then its mission. */
export function FleetNode({ nodeId }: { nodeId: string }) {
  const t = useMessages(nodesMessages).fleet;
  const record = useNodes((s) => s.nodes[nodeId]);
  const links = useCanvas((s) => s.links[nodeId] ?? NO_LINKS);
  const frames = useCanvas((s) => s.frames);
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const hostRef = useRef<HTMLDivElement>(null);
  const session = record?.kind === "fleet" ? record.payload.session : undefined;
  const now = useNow(15_000);
  const clock = record?.kind === "fleet" && record.payload.mission ? clockText(record.payload.mission, now) : null;

  useEffect(() => {
    const current = nodesStore.getState().nodes[nodeId];
    // A Fleet of before gets its session when first shown.
    if (current?.kind !== "fleet" || current.payload.session) return;
    nodesStore.getState().update(nodeId, { session: fleetSession(current.payload.name, defaultLaunchOptions(current.workspaceId), fleetAgent()) });
    markForAutostart(nodeId);
  }, [nodeId]);
  useTerminalHost(nodeId, hostRef, session !== undefined);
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

  const linked = linkedAgents(links, frames);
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
        agentIds={linked.agentIds}
      />
      <div ref={sessionAreaRef} className={cn(TERMINAL_BODY, "min-h-30 bg-dp-terminal")}>
        <div ref={hostRef} className="relative h-full w-full overflow-hidden" />
        {session && <ResumeCard nodeId={nodeId} payload={session} status={status} left={activity?.left} />}
        {status.state === "error" && status.kind === "toolsUnavailable" && <ToolsUnavailable nodeId={nodeId} message={status.message} />}
      </div>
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
  agentIds: readonly string[];
}) {
  const { nodeId, name, session, status, activity, clock, agentIds } = props;
  const t = useMessages(nodesMessages).fleet;
  const quickNoteLabel = useMessages(noteMessages).add;
  const copyLinkLabel = useMessages(nodesMessages).link.copy;
  const [editing, setEditing] = useState(false);
  // "Rename" of the Fleet's radial menu.
  useUiRequest("renameFleet", (request) => {
    if (request.id !== nodeId) return false;
    setEditing(true);
    return true;
  });
  const running = status.state === "running";
  // Remote Control is Claude Code's alone (`hasRemote`): a Codex Fleet has none. The pill's tint is its own CLI's, as a terminal's.
  const claude = session?.agent === "claude";
  const noTeam = agentIds.length === 0;
  return (
    <NodeHeader>
      <Network className="size-4 shrink-0 text-dp-accent" />
      <NameField value={name} editing={editing} onEditingChange={setEditing} onCommit={(next) => renameFleet(nodeId, next)} />
      {!editing && <FleetTypeMark nodeId={nodeId} />}
      <NodeHeaderEnd>
        {/* From 28rem of header on, like a terminal's chips; a narrower node has the same switch in its Edit panel. Claude's levels, or Settings' map for a Codex team. */}
        <div className={cn(WIDE_ONLY, "items-center gap-1")}>
          {clock && (
            <span title={t.clockTitle} className="font-mono text-dp-text-2 tabular-nums">
              {clock}
            </span>
          )}
          <NodeRouterToggle nodeId={nodeId} />
        </div>
        <StatusPill status={status} activity={activity} indigo={AGENTS[session?.agent ?? "claude"].tint === INDIGO} labelClassName="@max-xs/head:sr-only" />
        {claude && <RemoteButton nodeId={nodeId} wanted={session.remoteControl === true} running={running} />}
        <EditButton nodeId={nodeId} />
        <HeaderMenu label={t.menu}>
          <DropdownMenuItem
            onSelect={() => {
              // The name field takes the keyboard: the closing menu must not hand it back to "⋯", and the field waits
              // until the menu's focus trap has let go, or it would lose the focus at once and end the rename (as ProjectCard's).
              keepFocusAfterMenu();
              requestAnimationFrame(() => setEditing(true));
            }}
          >
            {t.rename}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              keepFocusAfterMenu();
              void quickNote(nodeId);
            }}
          >
            {quickNoteLabel}
          </DropdownMenuItem>
          {/* Its dummyplane:// address, which an agent reads with read_node. */}
          <DropdownMenuItem onSelect={() => void copyNodeLink("fleet", nodeId)}>{copyLinkLabel}</DropdownMenuItem>
          <DropdownMenuSeparator />
          {/* The agents wired to the Fleet. With none, there is nothing to pause: greyed by its ink, the reason beside it (as PlanMenu's). */}
          {noTeam ? (
            <>
              <NoTeamItem label={t.pauseAll} reason={t.noAgentLinked} />
              <NoTeamItem label={t.resumeAll} reason={t.noAgentLinked} />
            </>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => void pauseAll(agentIds)}>{t.pauseAll}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void resumeAll(agentIds)}>{t.resumeAll}</DropdownMenuItem>
            </>
          )}
          {claude && <RemoteMenuItems nodeId={nodeId} agentIds={agentIds} />}
          {/* The router's switch is in the header from 28rem on; here it is, at any width. */}
          <RouterMenuItem nodeId={nodeId} />
          <MenuFoot nodeId={nodeId} />
        </HeaderMenu>
        <HeaderButton label={t.close} onClick={() => requestCloseFleet(nodeId)}>
          <X />
        </HeaderButton>
      </NodeHeaderEnd>
    </NodeHeader>
  );
}

/** A row of the ⋯ menu that has nothing to act on: greyed by its ink, not by the menu's opacity-50, so the reason beside it stays at text-3's 4.5:1. */
function NoTeamItem({ label, reason }: { label: string; reason: string }) {
  return (
    <DropdownMenuItem disabled className="text-dp-text-3 data-disabled:opacity-100">
      {label}
      <span className="ml-auto text-xs text-dp-text-3">{reason}</span>
    </DropdownMenuItem>
  );
}

/** How many of these sessions that run Claude want Remote Control: none, some or all (none counted when none runs Claude). */
function remoteWish(nodes: Record<string, NodeRecord>, ids: readonly string[]): "none" | "some" | "all" {
  const claude = ids.flatMap((id) => {
    const session = sessionOf(nodes[id]);
    return session?.agent === "claude" ? [session] : [];
  });
  const wanting = claude.filter((session) => session.remoteControl === true).length;
  return wanting === 0 ? "none" : wanting === claude.length ? "all" : "some";
}

/**
 * The Fleet and its team, followed from the phone: on while one of them lacks it, off while one has it. Rows of a Claude
 * Fleet only; each shows only when it would change something.
 */
function RemoteMenuItems({ nodeId, agentIds }: { nodeId: string; agentIds: readonly string[] }) {
  const t = useMessages(nodesMessages).fleet;
  const ids = [nodeId, ...agentIds];
  // A string, not an object: a selector that returned a new one each time would draw again for ever.
  const wish = useNodes((s) => remoteWish(s.nodes, ids));
  return (
    <>
      {wish !== "all" && <DropdownMenuItem onSelect={() => void setRemoteControlAll(ids, true)}>{t.remoteTeam}</DropdownMenuItem>}
      {wish !== "none" && <DropdownMenuItem onSelect={() => void setRemoteControlAll(ids, false)}>{t.remoteOff}</DropdownMenuItem>}
    </>
  );
}

/**
 * The foot of the ⋯ menu: what the Fleet needs only now and then. "Clean up leftovers…" reads what past missions left in
 * the project and asks first; its question stands in the mission panel's foot. Not while the team forms: a launch is
 * under way in the project. No separator when nothing follows it.
 */
function MenuFoot({ nodeId }: { nodeId: string }) {
  const leftovers = useMessages(missionMessages).leftovers;
  const askable = useNodes((s) => {
    const state = missionOf(s.nodes[nodeId])?.state;
    return state !== undefined && state !== "lancement";
  });
  // The frames change when the Fleet joins or leaves a group: "Remove from group" (LeaveGroupItem) follows while the menu is open.
  useCanvas((s) => s.frames);
  if (!askable && groupHolding(nodeId) === null) return null;
  return (
    <>
      <DropdownMenuSeparator />
      {askable && (
        <DropdownMenuItem
          onSelect={async () => {
            const asked = await askLeftovers(nodeId);
            if (asked.refused) toastError(leftovers.failed, { error: asked.text });
          }}
        >
          {leftovers.menu}
        </DropdownMenuItem>
      )}
      <LeaveGroupItem nodeId={nodeId} />
    </>
  );
}
