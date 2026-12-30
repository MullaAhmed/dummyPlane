import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Scale, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { latestCard } from "@/kanban/carried";
import { Button } from "@/components/ui/button";
import { RoleMark } from "@/components/marks";
import { accountsMessages } from "@/accounts/messages";
import { useAccounts } from "@/accounts/store";
import { useUiRequest } from "@/commands/uiRequests";
import { useCanvas } from "@/canvas/canvasStore";
import { groupOf } from "@/canvas/groups";
import { AGENTS, AGENTS_WITHOUT_OPTIONS, INDIGO } from "@/agents/catalog";
import { noteLaunched } from "@/agents/defaultAgent";
import { RemoteButton } from "@/agents/RemoteButton";
import { Hint, HintedButton } from "@/shell/buttons";
import { modelLabel } from "@/mission/router";
import type { CommandContext } from "@/commands/command";
import { CommandItem } from "@/menus/CommandItem";
import { MenuRows, commandVisible } from "@/menus/MenuRows";
import { useMenuEntries } from "@/menus/useMenuEntries";
import { ROLES } from "@/agents/roles";
import type { AgentId } from "@/ipc/pty";
import { RouterFollowItem, routerInertText } from "@/mission/RouterToggle";
import { cn } from "@/lib/utils";
import { isAsleep, type TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { nodesStore, useNodes } from "@/store/nodes";
import { useRestarting, type TerminalStatus } from "@/store/terminalStatus";
import { switchedAgent } from "./launch";
import { leaveShellAgent } from "./shellAgent";
import { presetApplies } from "@/agentPresets/fingerprint";
import { EditButton } from "./EditButton";
import { NameField } from "./NameField";
import { spawnedTask } from "@/agents/taskSummary";
import { workLine } from "@/agents/workLine";
import { HeaderButton, HeaderMenu, keepFocusAfterMenu, NodeHeader, NodeHeaderEnd, NodeTitle, WIDE_ONLY } from "./NodeHeader";
import { resumes } from "./resumes";
import { PresetChip } from "./PresetChip";
import { RamChip } from "./RamChip";
import { StatusPill } from "./StatusPill";
import { AutonomyMark } from "@/autonomy/AutonomyMark";
import { autonomyMessages } from "@/autonomy/messages";
import { TerminalOptionsDialog } from "./TerminalOptionsDialog";
import { useMessages } from "@/i18n";
import { ChatListDialog } from "@/chat/list/ChatListDialogs";
import type { Asking } from "@/chat/list/ChatListMenu";
import { apply } from "@/chat/list/useChatList";
import { ChatCopyRows, InChatListRow, NewOnBranchRow } from "./ChatRows";
import { nodesMessages } from "@/nodes/messages";
import { AgentViewSwitch, hasTwoViews } from "./AgentViewSwitch";

// Other parts of the app (the agents panel) draw their rows with the header's button.
export { HeaderButton };

function switchAgent(nodeId: string, payload: TerminalPayload, agent: AgentId) {
  nodesStore.getState().update(nodeId, switchedAgent(payload, agent));
  noteLaunched(agent);
  // "Shell" while the agent the user started in it runs: it stays a shell, that process is not turned into the agent again.
  if (agent === "shell" && payload.fromShell) leaveShellAgent(nodeId);
}

/**
 * Everything a terminal does now and then, behind its header's "⋯": the row
 * keeps the agent, the name, where it stands and Close, and a narrow node
 * still has room for its name. A session whose CLI takes its conversation up again restarts three ways (two where
 * it cannot take the latest in its folder), the others one: its rows are the registry's, each gated by the capability table.
 */
function TerminalMenu(props: { nodeId: string; payload: TerminalPayload; running: boolean; onDuplicate?: () => void }) {
  const { nodeId, payload, running, onDuplicate } = props;
  // What a row of "In the chat list" asks first (a time to snooze until): the menu is shut by then.
  const [asking, setAsking] = useState<Asking | null>(null);
  const t = useMessages(nodesMessages).header;
  // A chat run by the engine (`@/engine`): its restart and stop are its own, its model its engine's (`chat.*` commands).
  const chat = payload.engine !== undefined;
  // Each row is a command of the registry (src/commands/catalog/current.ts) for this terminal, not the one that has the keyboard.
  // While a restart is under way its rows are greyed (their commands say so): read again when it starts and ends.
  useRestarting(nodeId);
  const ctx = useMemo<CommandContext>(
    () => ({ project: true, workspaceId: nodesStore.getState().nodes[nodeId]?.workspaceId ?? null, terminalCount: 1, terminalId: nodeId }),
    [nodeId],
  );
  const entries = useMenuEntries("menu.terminal");
  /** One key of the menu: a command of the registry, or a block of this menu's own. */
  const render = (key: string): ReactNode => {
    switch (key) {
      case "chat.newOnBranch":
        return <NewOnBranchRow nodeId={nodeId} payload={payload} running={running} />;
      case "chat.inList":
        return payload.engine ? <InChatListRow threadId={payload.engine.threadId} ask={setAsking} /> : null;
      // A chat's links are in its "Copy", with its ID, branch and path; a terminal has its one link.
      case "terminal.copyLink":
        return chat ? <ChatCopyRows nodeId={nodeId} payload={payload} running={running} ctx={ctx} /> : <CommandItem id={key} ctx={ctx} />;
      case "terminal.duplicate":
        return <CommandItem id={key} ctx={ctx} run={onDuplicate} />;
      case "terminal.note":
      case "chat.find":
        return <CommandItem id={key} ctx={ctx} before={keepFocusAfterMenu} />;
      case "terminal.restart":
        if (chat) {
          return (
            <>
              <CommandItem id="chat.restart" ctx={ctx} />
              <CommandItem id="chat.compact" ctx={ctx} />
            </>
          );
        }
        return resumes(payload) ? (
          <>
            <DropdownMenuLabel>{t.relaunch}</DropdownMenuLabel>
            <CommandItem id="terminal.resumeSession" ctx={ctx} />
            <CommandItem id="terminal.newSession" ctx={ctx} />
            <CommandItem id="terminal.continueLatest" ctx={ctx} />
          </>
        ) : (
          <CommandItem id="terminal.relaunch" ctx={ctx} />
        );
      // The router's switch is in an agent's foot, beside Link, once; here only the way back to following Settings, while it is set (and where it has something to route).
      case "router.follow":
        return <RouterFollowItem nodeId={nodeId} />;
      // The model chip says it from 28rem of header on; here it is said, and cleared, at any width.
      case "terminal.model":
        return (
          <>
            <DropdownMenuLabel>{t.modelChosen(modelLabel(payload.model ?? ""))}</DropdownMenuLabel>
            <CommandItem id="terminal.modelDefault" ctx={ctx} />
          </>
        );
      case "terminal.stop":
        return <CommandItem id={chat ? "chat.stop" : key} ctx={ctx} />;
      default:
        return <CommandItem id={key} ctx={ctx} />;
    }
  };
  const visible = (key: string) => {
    if (key === "chat.newOnBranch" || key === "chat.inList") return chat;
    // A terminal's menu is its own: these are a chat's, whose menu the Chat view has too (a terminal has them elsewhere).
    if (!chat && (key === "terminal.rename" || key === "terminal.close" || key === "terminal.link")) return false;
    if (key === "terminal.copyDummyPlaneLink") return !chat && commandVisible(key, ctx);
    if (key === "terminal.duplicate") return onDuplicate !== undefined;
    if (key === "terminal.restart") return chat ? commandVisible("chat.restart", ctx) : true;
    // A Decider runs on its fixed model (`@/autonomy/decider`): the router never picks one for it.
    if (key === "router.follow") return !payload.decider && !routerInertText(payload);
    if (key === "terminal.model") return !chat && payload.model !== undefined;
    if (key === "terminal.stop") return chat ? commandVisible("chat.stop", ctx) : running && commandVisible(key, ctx);
    return commandVisible(key, ctx);
  };
  return (
    <>
      <HeaderMenu label={t.more}>
        <MenuRows entries={entries} render={render} visible={visible} />
      </HeaderMenu>
      {asking && <ChatListDialog asking={asking} shown={NONE_SHOWN} change={(ids, change) => void apply(ids, change)} close={() => setAsking(null)} />}
    </>
  );
}

/** A snooze's time is asked of no chat's name or cards. */
const NONE_SHOWN = { chatOf: () => undefined, cardsOf: () => 0 };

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
      className="max-w-24 truncate px-1 dp-chrome-text text-dp-text-2"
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
      <span data-coordinator className="shrink-0 rounded-sm border border-dp-line px-1.5 dp-chrome-text leading-5 text-dp-text-2">
        {t.coordinator}
      </span>
    </Hint>
  );
}

/**
 * The Decider's own mark, where another agent's header has its agent's mark and the switch to another CLI: a still
 * scale, no menu. It is another kind of agent, which answers for the user, and it never changes CLI.
 */
function DeciderGlyph() {
  const t = useMessages(autonomyMessages).mark;
  return (
    <Hint label={t.glyphHint}>
      <span data-decider-mark role="img" aria-label={t.glyph} className="flex size-7 shrink-0 items-center justify-center text-dp-text-2">
        <Scale aria-hidden className="size-4" />
      </span>
    </Hint>
  );
}

/** The Decider's model, fixed (`@/autonomy/decider` DECIDER_MODEL): said, never offered to change. */
function FixedModel({ model }: { model: string }) {
  const t = useMessages(autonomyMessages).mark;
  return (
    <Hint label={t.modelHint(modelLabel(model))}>
      <span data-model={model} className="px-1 font-mono dp-chrome-text text-dp-text-2">
        {modelLabel(model)}
      </span>
    </Hint>
  );
}

/**
 * A chat's agent, where a terminal's header has its switch to another CLI: a still mark, no menu. A chat stays on the
 * agent it started with (`switchedAgent` relaunches a process, which a chat has none of), and its launch options are
 * the engine's.
 */
function ChatAgentMark({ agent }: { agent: AgentId }) {
  const t = useMessages(nodesMessages).header;
  const meta = AGENTS[agent];
  return (
    <Hint label={t.chatAgent(meta.label)}>
      <span data-chat-agent={agent} role="img" aria-label={meta.label} className="flex size-7 shrink-0 items-center justify-center">
        <meta.Icon aria-hidden className="size-4" />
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
 * Remote Control's state, Edit, "⋯" for the rest, Close. Chips of the memory it holds,
 * the account and the model join them from 28rem of header on.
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
  /** An action of this node's own, before Edit: a chat's way to its Chat view. */
  extra?: ReactNode;
}) {
  const { nodeId, payload, status, activity, onDuplicate, onClose, showStatus = true, extra } = props;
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
  // A Decider stands in its agents' group but is none of its workers (`@/canvas/groups`): no role of the group.
  const role = useCanvas((s) => groupOf(s.frames, nodeId)?.group.role);
  const decider = payload.decider === true;
  // A chat run by the engine: no process of its own, so nothing that acts on one (Remote Control, its account, a switch of CLI).
  const chat = payload.engine;
  const roleWord = useMessages(autonomyMessages).mark.decider;
  const running = status.state === "running";
  const shown = payload.name || meta.label;
  // A sub-agent says beside its name what it was asked (spawn_agent); its tooltip says the rest.
  const { spawnedBy, task, title, staleTitle } = payload;
  const spawned = useMemo(() => spawnedTask({ spawnedBy, task, title, staleTitle }), [spawnedBy, task, title, staleTitle]);
  // An agent the person began says its title there, once it has one of its own.
  const own = spawned || payload.agent === "shell" || decider ? "" : workLine(payload);
  // One that carries a card of a board (spawn_agent's `card`) says which instead: no line joins it to the board in its
  // family's group (@/agents/wireRest), so its header does. Until its work is done, which lets the card go.
  const carried = latestCard(payload);
  const card = useNodes((s) => {
    const board = carried && s.nodes[carried.board];
    return board?.kind === "kanban" ? board.payload.cards[carried!.card]?.title : undefined;
  });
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
      {decider ? (
        <DeciderGlyph />
      ) : chat || payload.chatAside ? (
        // A chat in terminal view stays its chat's agent: no switch to another CLI, which would drop its session.
        <ChatAgentMark agent={payload.agent} />
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" aria-label={t.agent} className="shrink-0 gap-0.5 rounded-md px-1">
              <meta.Icon className="size-4" />
              <ChevronDown className="size-3 text-dp-text-2" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {/* Only agents that start without options can be switched to from the header. */}
            {AGENTS_WITHOUT_OPTIONS.map((id) => {
              const Icon = AGENTS[id].Icon;
              return (
                <DropdownMenuItem key={id} onSelect={() => switchAgent(nodeId, payload, id)}>
                  <Icon /> {AGENTS[id].label}
                  {id === payload.agent && <span className="ml-auto text-dp-text-2">{t.current}</span>}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setOptionsOpen(true)}>{t.options}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {/* The group's role, as a short bar of its colour, named: a dot here read as a second status dot (the signature is the
          status dot alone). A terminal in no group shows nothing. */}
      {role && !decider && (
        <Hint label={ROLES[role].label}>
          <RoleMark color={ROLES[role].color} label={ROLES[role].label} data-role={role} />
        </Hint>
      )}
      {/* Renaming, the field takes the row alone. */}
      {spawned && !editing ? <NodeTitle name={name} line={card ? t.card(card) : spawned.line} detail={spawned.detail} /> : own && !editing ? <NodeTitle name={name} line={own} detail={own} /> : name}
      {/* At any width, beside the name: the name truncates first. */}
      {payload.coordinator && !editing && <ManagerBadge />}
      {/* The one that answers for the user: its role beside its name, as a Manager's, once its name no longer says it. */}
      {decider && !editing && shown.trim().toLowerCase() !== roleWord.toLowerCase() && <AutonomyMark payload={payload} />}
      <NodeHeaderEnd>
        {/* An agent's alone, while it runs: a Shell's memory is the person's own, a sleeping agent holds none. */}
        {running && payload.agent !== "shell" && !isAsleep(payload) && (
          <div className={cn(WIDE_ONLY, "items-center")}>
            <RamChip nodeId={nodeId} />
          </div>
        )}
        {/* Which agents will not wait for the user ("Auto"). */}
        {!decider && <AutonomyMark payload={payload} />}
        {showStatus && (
          <StatusPill
            status={status}
            activity={activity}
            indigo={meta.tint === INDIGO}
            report={payload.lastReport?.status}
            asleep={isAsleep(payload)}
            labelClassName="@max-xs/head:sr-only"
            shell={payload.agent === "shell"}
          />
        )}
        <div className={cn(WIDE_ONLY, "items-center gap-1")}>
          {presetApplies(payload) && <PresetChip nodeId={nodeId} payload={payload} />}
          {payload.agent === "claude" && !chat && <AccountChip accountId={payload.accountId} />}
          {/* A chat's field says its model, and changes it. */}
          {!chat && payload.model && (decider ? <FixedModel model={payload.model} /> : <ModelChip nodeId={nodeId} model={payload.model} />)}
        </div>
        {payload.agent === "claude" && !chat && <RemoteButton nodeId={nodeId} wanted={payload.remoteControl === true} running={running} />}
        {/* In a narrow node it is in "⋯" alone: the buttons after it stay whole. */}
        {hasTwoViews(payload) && (
          <div className="flex shrink-0 @max-[21rem]/head:hidden">
            <AgentViewSwitch nodeId={nodeId} payload={payload} />
          </div>
        )}
        {extra}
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
