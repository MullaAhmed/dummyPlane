import { useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { RoleMark } from "@/components/marks";
import { accountsMessages } from "@/accounts/messages";
import { useAccounts } from "@/accounts/store";
import { useUiRequest } from "@/commands/uiRequests";
import { useCanvas } from "@/canvas/canvasStore";
import { groupOf } from "@/canvas/groups";
import { agentInk, AGENTS, AGENTS_WITHOUT_OPTIONS, INDIGO } from "@/agents/catalog";
import { LeaveGroupItem } from "@/agents/LeaveGroupItem";
import { RemoteButton } from "@/agents/RemoteButton";
import { Hint, HintedButton } from "@/shell/buttons";
import { modelLabel } from "@/mission/router";
import { openReview } from "@/review/reviewStore";
import { ROLES } from "@/agents/roles";
import type { AgentId } from "@/ipc/pty";
import { RouterMenuItem, routerInertText } from "@/mission/RouterToggle";
import { cn } from "@/lib/utils";
import type { TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { useRestarting, type TerminalStatus } from "@/store/terminalStatus";
import { newConversation, switchedAgent, type LaunchMode } from "./launch";
import { restartByHand } from "./restartByHand";
import { leaveShellAgent } from "./shellAgent";
import { minimizeTerminal } from "./minimize";
import { EditButton } from "./EditButton";
import { NameField } from "./NameField";
import { spawnedTask } from "@/agents/taskSummary";
import { HeaderButton, HeaderMenu, keepFocusAfterMenu, NodeHeader, NodeHeaderEnd, NodeTitle, WIDE_ONLY } from "./NodeHeader";
import { noteMessages } from "@/nodes/note/messages";
import { quickNote } from "@/nodes/note/quickNote";
import { relaunchTerminal, stopTerminal } from "./registry";
import { StatusPill } from "./StatusPill";
import { TerminalOptionsDialog } from "./TerminalOptionsDialog";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { copyNodeLink } from "@/nodes/copyLink";

// Other parts of the app (the agents panel) draw their rows with the header's button.
export { HeaderButton };

function switchAgent(nodeId: string, payload: TerminalPayload, agent: AgentId) {
  nodesStore.getState().update(nodeId, switchedAgent(payload, agent));
  // "Shell" while the agent the user started in it runs: it stays a shell, that process is not turned into the agent again.
  if (agent === "shell" && payload.fromShell) leaveShellAgent(nodeId);
}

/**
 * Everything a terminal does now and then, behind its header's "⋯": the row
 * keeps the agent, the name, where it stands and Close, and a narrow node
 * still has room for its name. A Claude session restarts three ways.
 */
function TerminalMenu(props: { nodeId: string; payload: TerminalPayload; running: boolean; onDuplicate?: () => void }) {
  const { nodeId, payload, running, onDuplicate } = props;
  const t = useMessages(nodesMessages).header;
  const duplicate = useMessages(nodesMessages).terminal.duplicate;
  const quickNoteLabel = useMessages(noteMessages).add;
  const copyLinkLabel = useMessages(nodesMessages).link.copy;
  // While a restart is under way its entries wait: a second one would kill the session the first is opening.
  const restarting = useRestarting(nodeId);
  const relaunch = (mode: LaunchMode) => restartByHand(nodeId, () => relaunchTerminal(nodeId, payload, mode));
  const newSession = () =>
    restartByHand(nodeId, () => {
      const fresh = newConversation();
      nodesStore.getState().update(nodeId, fresh);
      return relaunchTerminal(nodeId, { ...payload, ...fresh }, "new");
    });
  return (
    <HeaderMenu label={t.more}>
      <DropdownMenuItem onSelect={() => openReview(nodeId)}>{t.review}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => minimizeTerminal(nodeId)}>{t.minimize}</DropdownMenuItem>
      {onDuplicate && <DropdownMenuItem onSelect={onDuplicate}>{duplicate}</DropdownMenuItem>}
      <DropdownMenuItem
        onSelect={() => {
          keepFocusAfterMenu();
          void quickNote(nodeId);
        }}
      >
        {quickNoteLabel}
      </DropdownMenuItem>
      {/* Its dummyplane:// address, which an agent reads with read_node. */}
      <DropdownMenuItem onSelect={() => void copyNodeLink("terminal", nodeId)}>{copyLinkLabel}</DropdownMenuItem>
      <LeaveGroupItem nodeId={nodeId} />
      <DropdownMenuSeparator />
      {payload.agent === "claude" ? (
        <>
          <DropdownMenuLabel>{t.relaunch}</DropdownMenuLabel>
          <DropdownMenuItem disabled={restarting} onSelect={() => relaunch("resume")}>
            {t.resumeSession}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={restarting} onSelect={newSession}>
            {t.newSession}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={restarting} onSelect={() => relaunch("continue")}>
            {t.latestInFolder}
          </DropdownMenuItem>
        </>
      ) : (
        <DropdownMenuItem disabled={restarting} onSelect={() => relaunch("new")}>
          {t.relaunch}
        </DropdownMenuItem>
      )}
      {/* The router's switch is in an agent's foot, beside Link; here it is on every terminal, with Follow. Greyed out where it has nothing to route. */}
      <DropdownMenuSeparator />
      <RouterMenuItem nodeId={nodeId} inert={routerInertText(payload)} />
      {/* The model chip says it from 28rem of header on; here it is said, and cleared, at any width. */}
      {payload.model && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t.modelChosen(modelLabel(payload.model))}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => nodesStore.getState().update(nodeId, { model: undefined })}>{t.modelDefault}</DropdownMenuItem>
        </>
      )}
      {running && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => stopTerminal(nodeId)}>
            {t.stopProcess}
          </DropdownMenuItem>
        </>
      )}
    </HeaderMenu>
  );
}

/**
 * The Claude profile a terminal started with, once there is a choice to show:
 * at least one profile besides the default one.
 */
export function AccountChip({ accountId }: { accountId?: string }) {
  const t = useMessages(accountsMessages);
  const profiles = useAccounts((s) => s.profiles);
  if (profiles.length === 0) return null;
  const profile = profiles.find((p) => p.id === accountId);
  return (
    <span
      data-account={profile?.id ?? "default"}
      title={t.chipTitle(profile?.configDir ?? t.defaultHint)}
      className="max-w-24 truncate px-1 text-xs text-dp-text-2"
    >
      {profile?.name ?? t.defaultName}
    </span>
  );
}

/**
 * A manager its spawner opened (spawn_agent's role "manager", `coordinator`): it runs its task with sub-agents of its
 * own. Beside its name in its header and on its Agents row; a mission's Manager has none, its title names its mission.
 */
export function ManagerBadge() {
  const t = useMessages(nodesMessages).header;
  return (
    <Hint label={t.coordinatorHint}>
      <span data-coordinator className="shrink-0 rounded-sm border border-dp-line px-1.5 text-xs leading-5 text-dp-text-2">
        {t.coordinator}
      </span>
    </Hint>
  );
}

/** The model a mission's router chose; it stays after the mission until cleared. */
function ModelChip({ nodeId, model }: { nodeId: string; model: string }) {
  const t = useMessages(nodesMessages).header;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* The app's hint, shut while its menu is open, not a native title. */}
        <HintedButton
          variant="ghost"
          size="xs"
          hint={t.modelChosen(model)}
          data-model={model}
          className="rounded-md px-1 font-mono font-normal text-dp-text-2 hover:text-dp-text"
        >
          {modelLabel(model)}
        </HintedButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => nodesStore.getState().update(nodeId, { model: undefined })}>
          {t.modelDefault}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Header of a terminal node. A row of essentials: the
 * agent, the name, where the process stands when the foot does not say it,
 * Remote Control's state, Edit, "⋯" for the rest, Close. Chips of the account and
 * the model join them from 28rem of header on.
 */
export function TerminalHeader(props: {
  nodeId: string;
  payload: TerminalPayload;
  status: TerminalStatus;
  activity?: AgentActivity;
  /** Offered in "⋯" when there is something to duplicate into. */
  onDuplicate?: () => void;
  /** The header's Close; a header without it only renders. */
  onClose?: () => void;
  /** False when the node's foot tells where the agent stands (./AgentFoot.tsx): one status dot per agent. */
  showStatus?: boolean;
}) {
  const { nodeId, payload, status, activity, onDuplicate, onClose, showStatus = true } = props;
  const t = useMessages(nodesMessages).header;
  const close = useMessages(nodesMessages).terminal.close;
  const [editing, setEditing] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  // "Rename" of the palette.
  useUiRequest("renameTerminal", (request) => {
    if (request.id !== nodeId) return false;
    setEditing(true);
    return true;
  });
  const meta = AGENTS[payload.agent];
  const role = useCanvas((s) => groupOf(s.frames, nodeId)?.group.role);
  const running = status.state === "running";
  const shown = payload.name || meta.label;
  // A sub-agent says under its name what it was asked (spawn_agent); its tooltip says the rest.
  const { spawnedBy, task, title, staleTitle } = payload;
  const spawned = useMemo(() => spawnedTask({ spawnedBy, task, title, staleTitle }), [spawnedBy, task, title, staleTitle]);
  const name = (
    <NameField
      value={shown}
      // The terminal's own title, on its name only; a sub-agent's task line's tooltip says it instead.
      detail={spawned ? undefined : payload.title}
      editing={editing}
      onEditingChange={setEditing}
      onCommit={(next) => {
        if (next) nodesStore.getState().update(nodeId, { name: next });
      }}
    />
  );

  return (
    // No native title on the header: it showed over every button's hint. The name carries the terminal's title.
    <NodeHeader>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="sm" aria-label={t.agent} className="shrink-0 gap-0.5 rounded-md px-1">
            <meta.Icon className="size-4" style={{ color: agentInk(meta.tint) }} />
            <ChevronDown className="size-3 text-dp-text-2" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {/* Only agents that start without options can be switched to from the header. */}
          {AGENTS_WITHOUT_OPTIONS.map((id) => {
            const Icon = AGENTS[id].Icon;
            return (
              <DropdownMenuItem key={id} onSelect={() => switchAgent(nodeId, payload, id)}>
                <Icon style={{ color: agentInk(AGENTS[id].tint) }} /> {AGENTS[id].label}
                {id === payload.agent && <span className="ml-auto text-dp-text-2">{t.current}</span>}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOptionsOpen(true)}>{t.options}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* The group's role, as a short bar of its colour, named: a dot here read as a second status dot (the signature is the
          status dot alone). A terminal in no group shows nothing. */}
      {role && (
        <Hint label={ROLES[role].label}>
          <RoleMark color={ROLES[role].color} label={ROLES[role].label} data-role={role} />
        </Hint>
      )}
      {/* Renaming, the 28px field takes the row alone: with the task line under it, it would not fit in 36px. */}
      {spawned && !editing ? <NodeTitle name={name} line={spawned.line} detail={spawned.detail} /> : name}
      {/* At any width, beside the name: the name truncates first. */}
      {payload.coordinator && !editing && <ManagerBadge />}
      <NodeHeaderEnd>
        {showStatus && (
          <StatusPill
            status={status}
            activity={activity}
            indigo={meta.tint === INDIGO}
            report={payload.lastReport?.status}
            asleep={payload.stoppedFinished === true}
            labelClassName="@max-xs/head:sr-only"
            shell={payload.agent === "shell"}
          />
        )}
        <div className={cn(WIDE_ONLY, "items-center gap-1")}>
          {payload.agent === "claude" && <AccountChip accountId={payload.accountId} />}
          {payload.model && <ModelChip nodeId={nodeId} model={payload.model} />}
        </div>
        {payload.agent === "claude" && <RemoteButton nodeId={nodeId} wanted={payload.remoteControl === true} running={running} />}
        <EditButton nodeId={nodeId} />
        <TerminalMenu nodeId={nodeId} payload={payload} running={running} onDuplicate={onDuplicate} />
        {onClose && (
          <HeaderButton label={close} onClick={onClose}>
            <X />
          </HeaderButton>
        )}
      </NodeHeaderEnd>
      {optionsOpen && <TerminalOptionsDialog nodeId={nodeId} payload={payload} onClose={() => setOptionsOpen(false)} />}
    </NodeHeader>
  );
}
