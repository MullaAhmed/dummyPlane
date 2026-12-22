import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Check, ChevronUp, ClipboardCopy, Folder, RotateCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { GeneratedText } from "@/openui/GeneratedText";
import { accountsMessages } from "@/accounts/messages";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { useAgents } from "@/agents/agentsStore";
import { can, hasPresets } from "@/agents/capabilities";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { remoteErrorText, useRemoteLink, type RemoteLink } from "@/agents/remoteControl";
import { switchRemote } from "@/agents/RemoteButton";
import { renameFleet } from "@/fleet/fleets";
import { claudeLaunchDefaults, skillStyle, skillStylePlugin, type ClaudeLaunchDefaults, type ExtensionChoice } from "@/ipc/claudeExtensions";
import { createBlankPreset } from "@/agentPresets/createPreset";
import type { ModelChoice } from "@/ipc/agentModels";
import type { Permission, ShellKind } from "@/ipc/pty";
import { EXTRA_KINDS, type SubagentExtras } from "@/ipc/subagentExtras";
import { MODEL_CHOICES, modelLabel, readCliModel, readEffort, settingsModelLabel, type EffortLevel } from "@/mission/router";
import { effortLevelsShown, levelsOf, ownAgentsOff } from "@/agents/modelEfforts";
import { useSubagentSettings } from "@/app/subagentSettings";
import { permissionHelpFor } from "./permissionHelp";
import { folderChange, folderLockOf, sameFolder, type FolderLock } from "@/nodes/terminal/folder";
import { SHELL_LABELS, shellsFor, takesOutputStyle, takesSetting } from "@/nodes/terminal/launch";
import { FleetStatusPill } from "@/nodes/fleet/FleetStatusPill";
import { StatusPill } from "@/nodes/terminal/StatusPill";
import type { TerminalPayload } from "@/nodes/types";
import { canInstallPlugin, installPresetPlugin } from "@/agentPresets/installPlugin";
import { agentPresetsMessages } from "@/agentPresets/messages";
import { missingText } from "@/agentPresets/presetLists";
import { showFreshPreset, showPreset } from "@/agentPresets/presetsIntentStore";
import { presetAsExtras } from "@/agentPresets/fingerprint";
import { presetBaseline, useRepoPresets, useTerminalPreset } from "@/agentPresets/terminalPreset";
import type { AgentPreset } from "@/agentPresets/types";
import { useActivity } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, sessionOf, updateSession, useNodes, type NodeRecord } from "@/store/nodes";
import { isRunning, useTerminalStatus } from "@/store/terminalStatus";
import { formatTokens } from "@/usage/usage";
import { useNodeSession } from "@/usage/usageStore";
import { AutonomousRow, offersAutonomy } from "@/autonomy/AutonomousRow";
import { offersManager } from "@/agents/manager";
import { ManagerRow } from "@/agents/ManagerRow";
import { Hint } from "@/shell/buttons";
import { CommandIconButton } from "@/menus/CommandIconButton";
import type { CommandContext } from "@/commands/command";
import { CODEX_KINDS, CodexExtensionList, useInstalledExtras } from "./CodexExtras";
import { ExtensionList, folderName, useClaudeExtensions, useClaudeFolder, type ExtensionKind } from "./ExtensionList";
import { adoptLiveFolder, announceFolderMove, restartTerminalByHand } from "./folderMove";
import { accountChange, flushLaunchRestart, keepStartedLaunch, launchEdited, restartNow, useRestartLine } from "./launchRestart";
import { canvasMessages } from "./messages";
import { NotOnFold } from "./NotOnFold";
import { keepCanvasFocus } from "./PanelAction";
import { SwitchRow } from "./SwitchRow";
import { useFolderMove, useLaunchRestartPending, useStartedLaunch, type FolderMove } from "./startedLaunch";
import { useAgentModels, type ModelsRead } from "./useAgentModels";
import { chatMessages } from "@/chat/messages";
import { modesShown } from "@/chat/useChatShown";
import { setChatEffort, setChatModel } from "@/engine/chatCommands";
import { chatModeOf } from "@/engine/chatMode";
import { setChatMode } from "@/engine/chatModePicker";
import { shellStore } from "@/engine/roster";
import type { ChatMode } from "@/nodes/types";
import { useStore } from "zustand";

/** The node alone on the selection, if the selection is exactly one terminal or one Fleet: the nodes that have an edit panel. */
export function selectedEditId(selectedIds: readonly string[], nodes: Record<string, NodeRecord>): string | null {
  const kind = selectedIds.length === 1 ? nodes[selectedIds[0]]?.kind : undefined;
  return kind === "terminal" || kind === "fleet" ? selectedIds[0] : null;
}

/**
 * The panel's one field look, for its inputs, its selects and its folder: a fill one step off the panel and a
 * hairline, not the control's 3:1 boundary eight times over; the pointer brings that boundary back (FIELD_HOVER). The
 * value stays at the primitives' UI step (13 px), 28 px tall; the focus ring is the primitives' own.
 */
const FIELD_LOOK = "border-dp-line bg-dp-field";
const FIELD_HOVER = "hover:border-dp-line-strong hover:bg-dp-field";
const FIELD = cn("h-7 rounded-md px-2", FIELD_LOOK, FIELD_HOVER);
/** A select of the panel: as tall as its fields, the same look. */
const CHOICE = cn("w-full rounded-md pl-2", FIELD_LOOK, FIELD_HOVER);
/** A button beside a field (Edit, New, Change…, Restart now): as tall, its word at the meta step (12 px), quiet until pointed at. */
const SIDE_BUTTON = "text-xs font-normal text-dp-text-2 hover:text-dp-text";

type Tab = "general" | ExtensionKind;
const KINDS: readonly ExtensionKind[] = ["skills", "plugins", "mcp", "agents"];

/** Radix's Select cannot hold an empty value: the choice of no `--model`, no `--permission-mode`, or the default account. */
const NONE = "none";
const PERMISSIONS: readonly Permission[] = ["ask", "edits", "work"];

/** Enter ends the edit and the field's blur saves it; Escape puts the stored value back first, so nothing changes. */
const endEdit = (stored: string) => (event: React.KeyboardEvent<HTMLInputElement>) => {
  if (event.key === "Escape") event.currentTarget.value = stored;
  if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
};

/**
 * A field that cannot be empty, left: the trimmed text when it is a new value; null when there is nothing to
 * save, an empty field getting the stored text back (a blank name keeps the stored one).
 */
function keepStored(input: HTMLInputElement, stored: string): string | null {
  const value = input.value.trim();
  if (!value) input.value = stored;
  return value && value !== stored ? value : null;
}

/** The session as it is stored now, not as this render saw it: two quick edits both count. */
const latestSession = (nodeId: string) => sessionOf(nodesStore.getState().nodes[nodeId]);

/**
 * What a selected terminal, or a selected Fleet, lets you do without opening its
 * menu. General, from what is true now to what it runs with: where it
 * stands (its status, step, last report and spending), its name, with a copy
 * (a duplicate beside it; not a Fleet) and a delete (its header's X, with the
 * same confirmation), Remote Control (applied at once), then under "Runs
 * with" its preset, model, effort, output style and permissions where its CLI takes them
 * (the capability table), its account (Claude's), folder, shell, or for a
 * custom command the command: a running one restarts on a change by itself
 * where that loses nothing (`launchRestart`), else is offered it. A Claude
 * terminal, and a Fleet, also gets its skills, plugins, MCP servers and
 * subagents, each on or off for it alone. The panel ends with a fold of what its
 * CLI does not do. A Fleet is edited through its agent session (`session`, nested
 * in its node): its model, effort and shell only.
 * The panel folds from its chevron, or from the Edit in its node's header (SelectionPanel).
 */
export function TerminalEdit({ nodeId, onFold }: { nodeId: string; onFold: () => void }) {
  const t = useMessages(canvasMessages).selection;
  const record = useNodes((s) => s.nodes[nodeId]);
  const [tab, setTab] = useState<Tab>("general");
  const bodyId = useId();
  const fleet = record?.kind === "fleet";
  const session = sessionOf(record);
  const name = nodeNameOf(record);
  const claude = session?.agent === "claude";
  // Codex lists its skills, plugins and MCP servers too (`extras`, built in the table), without subagents.
  const codex = session?.agent === "codex" && can("codex", "extras");
  const tabbed = claude || codex;
  const shown: Tab = tabbed && (claude || tab !== "agents") ? tab : "general";
  // The four lists follow the folder Claude runs in while a run is live (a `claude` started by hand after a `cd`),
  // else the saved one. The next launch still starts in the saved folder.
  const { folder, live } = useClaudeFolder(nodeId, session?.cwd ?? "");
  const { lists, retry } = useClaudeExtensions(folder, session?.accountId, claude && shown !== "general");
  const codexLists = useInstalledExtras("codex", session?.cwd ?? "", codex && shown !== "general");
  // What the lists' switches act on top of: a sub-agent's spawner's pick, else the preset it started from.
  const preset = useTerminalPreset(nodeId, session);
  const baseline = session?.extras ? { extras: session.extras } : preset.preset ? presetBaseline(preset.preset) : undefined;
  // The panel folds, or shows another node: a restart its changes wait for goes now (`launchRestart`).
  useEffect(() => () => flushLaunchRestart(nodeId), [nodeId]);
  if (!record) return null;

  const general = <General nodeId={nodeId} record={record} session={session} liveFolder={claude ? live : null} preset={session?.extras ? undefined : preset.preset} />;
  return (
    <section aria-label={t.edit} className="flex min-h-0 flex-col gap-3">
      {/* The panel's head: its title in the primary text, a step above the field labels; the chevron quiet until pointed at. */}
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-(length:--text-ui) leading-6 font-medium text-dp-text">{t.editTerminal(name || (fleet ? t.thisFleet : t.thisTerminal))}</p>
        {/* Says what it does in the app's hint (a group's chevron, over the canvas, keeps a native title). */}
        <Hint label={t.foldPanel}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t.foldPanel}
            // Where the keyboard lands when the panel opens from the keyboard (SelectionPanel).
            data-fold
            aria-expanded
            aria-controls={bodyId}
            onMouseDown={keepCanvasFocus}
            onClick={onFold}
            // Ghost buttons tint while aria-expanded (a menu's trigger); this one is expanded whenever the panel is open.
            // Its glyph stands 4 px from the panel's edge, over the switches' column (-mr-1).
            className="-mr-1 text-dp-text-3 hover:text-dp-text aria-expanded:bg-transparent aria-expanded:text-dp-text-3 aria-expanded:hover:bg-dp-hover aria-expanded:hover:text-dp-text"
          >
            <ChevronUp className="size-3.5" />
          </Button>
        </Hint>
      </div>
      <div id={bodyId} className="flex min-h-0 flex-col">
        {tabbed && session ? (
          <PanelTabs value={shown} onValueChange={(value) => setTab(value as Tab)} className="min-h-0 flex-1 gap-3">
            {/* The five labels on one hairline, never a scroller: they fit the panel's width (PANEL_WIDTH) with room to spare. */}
            <PanelTabsList look="line" className="w-full shrink-0">
              {(["general", ...(claude ? KINDS : CODEX_KINDS)] as const).map((value) => (
                <PanelTabsTrigger key={value} value={value} onMouseDown={keepCanvasFocus}>
                  {t.tabs[value]}
                </PanelTabsTrigger>
              ))}
            </PanelTabsList>
            <PanelTabsContent value="general" className={SCROLLS}>
              {general}
            </PanelTabsContent>
            {(claude ? KINDS : CODEX_KINDS).map((kind) => (
              <PanelTabsContent key={kind} value={kind} className="min-h-0 flex-1">
                {claude ? (
                  <ExtensionList nodeId={nodeId} kind={kind} cwd={folder} saved={live ? session.cwd : null} choice={session.extensions} baseline={baseline} lists={lists} onRetry={retry} />
                ) : (
                  <CodexExtensionList nodeId={nodeId} kind={kind as (typeof CODEX_KINDS)[number]} listing={codexLists.listing} onRetry={codexLists.retry} base={preset.preset ? presetAsExtras(preset.preset) : undefined} />
                )}
              </PanelTabsContent>
            ))}
          </PanelTabs>
        ) : (
          <div className={cn(SCROLLS, "grid grid-cols-1 gap-4")}>
            {general}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * A page of the panel that scrolls when the canvas is short; its fields keep their focus rings (4 px of room above and
 * under), and its switch rows their hover fill and their switches' hit area, 8 px past the text at each side.
 */
const SCROLLS = "-mx-2 -my-1 min-h-0 overflow-y-auto px-2 py-1";

/**
 * The General page, in three groups: where the agent stands now, who it is
 * (its name, Remote Control), and what it runs with. Each setting is one row,
 * its label beside it.
 */
function General({
  nodeId,
  record,
  session,
  liveFolder,
  preset,
}: {
  nodeId: string;
  record: NodeRecord;
  session: TerminalPayload | undefined;
  liveFolder: string | null;
  /** The agent preset it starts from: what its launch takes where this panel names nothing (`effectiveLaunch`). */
  preset?: AgentPreset;
}) {
  const t = useMessages(canvasMessages).selection;
  const lock = useNodes((s) => folderLockOf(nodeId, s.nodes));
  const shells = useAgents((s) => s.shells);
  const profiles = useAccounts((s) => s.profiles);
  const restartPending = useLaunchRestartPending(nodeId, session);
  const folderMove = useFolderMove(nodeId, session);
  const running = useTerminalStatus(nodeId).state === "running";
  const fleet = record.kind === "fleet";
  const name = nodeNameOf(record);
  const claude = session?.agent === "claude";
  const agent = session?.agent;
  const cli = agent ? AGENTS[agent].label : "";
  // A chat run by the engine (`@/engine`): its model, effort and permissions are its thread's, sent to the engine; nothing
  // of a process (Remote Control, account, shell, a move to another folder) is its.
  const chat = session?.engine !== undefined;
  /** A row shows where its CLI's cell is built (the capability table): never one it would ignore. */
  const takes = (setting: "model" | "effort" | "permission") => !chat && agent !== undefined && takesSetting(agent, setting);
  // The repo's presets, the choices of the Preset row: read for a Claude terminal a preset may apply to.
  const takesPresets = agent !== undefined && hasPresets(agent);
  const repo = useRepoPresets(nodeId, takesPresets && !fleet && !session?.role && !session?.extras);
  // A preset runs on one CLI: this terminal's choices are the ones of its own.
  const presetChoices = repo.presets.filter((p) => p.agent === agent);
  const ids = { name: useId(), model: useId(), outputStyle: useId(), permission: useId(), account: useId(), shell: useId(), command: useId() };
  // What Claude's settings give a launch that names neither: the model's label and the effort's level read them.
  const defaults = useLaunchDefaults(claude ? session?.cwd : undefined, session?.accountId, running);
  const ownModel = useOwnModelLabel(nodeId, session, running, defaults);
  // A CLI that lists its models (Codex's catalog) names them here, and its effort levels follow the model chosen.
  const listsModels = agent !== undefined && !claude && takes("model") && can(agent, "modelList");
  const models = useAgentModels(agent ?? "claude", session?.cwd ?? "", listsModels);
  const permissionHelp = permissionHelpFor(t, agent);
  // Under the folder: why it is fixed, and while Claude runs in another one (started by hand after a `cd`), which:
  // the lists follow it, the next launch doesn't, unless that folder is made the terminal's (a folder that is fixed
  // stays). Not the folder it was moved from: the notice above says that one.
  const fixedFolder = chat ? t.folderChat : lock && (lock === "fleet" ? t.folderFleet : t.folderMission);
  const otherFolder = liveFolder && !(folderMove && sameFolder(liveFolder, folderMove.from)) ? liveFolder : null;
  const folderNote = (fixedFolder || otherFolder) && (
    <>
      {fixedFolder && <span className="block">{fixedFolder}</span>}
      {otherFolder && (
        <span data-running-folder title={otherFolder} className="block">
          {t.runningFolder(AGENTS[session?.agent ?? "claude"].label, folderName(otherFolder))}
        </span>
      )}
      {otherFolder && !lock && (
        // As quiet as "Change…"; its label wraps rather than lose the folder's name.
        <Hint label={<span className="font-mono break-all">{otherFolder}</span>}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onMouseDown={keepCanvasFocus}
            onClick={() => adoptLiveFolder(nodeId, otherFolder)}
            className={cn("mt-1 h-auto min-h-7 max-w-full justify-start py-1 text-left whitespace-normal", SIDE_BUTTON)}
          >
            {t.adoptFolder(folderName(otherFolder))}
          </Button>
        </Hint>
      )}
    </>
  );

  const commitName = (input: HTMLInputElement) => {
    const next = keepStored(input, name);
    if (next === null) return;
    if (fleet) renameFleet(nodeId, next);
    else nodesStore.getState().update(nodeId, { name: next });
  };
  /**
   * A setting read at the next launch: a running terminal keeps the one it started with (`launched`) until it restarts,
   * which the change makes by itself where it loses nothing (`launchEdited`), else offers.
   */
  const setLaunch = (patch: Partial<TerminalPayload>) => {
    const before = latestSession(nodeId);
    if (!before) return;
    keepStartedLaunch(nodeId, before);
    updateSession(nodeId, patch);
    launchEdited(nodeId);
  };
  const commitCommand = (value: string) => {
    const command = value.trim();
    if (command !== session?.command) setLaunch({ command });
  };
  /** Claude keeps each conversation in its profile's folder: another account starts a new one, as another folder does. */
  const setAccount = (accountId: string | undefined) => {
    const before = latestSession(nodeId);
    if (!before || accountId === before.accountId) return;
    // Back to the account it runs on: the conversation it runs is its again, nothing new to say.
    const { patch, fresh } = accountChange(before, accountId, isRunning(nodeId));
    setLaunch(patch);
    if (fresh) toast.info(t.accountNewConversation, { description: t.accountConversationKept });
  };
  // The buttons beside the name are the registry's own Duplicate and Close (their name, glyph and way of running).
  const commandContext: CommandContext = {
    project: true,
    workspaceId: record.workspaceId ?? null,
    terminalCount: 1,
    terminalId: fleet ? null : nodeId,
    fleetId: fleet ? nodeId : null,
  };
  const restart = () => void restartTerminalByHand(nodeId);
  const restartLine = useRestartLine(nodeId, t.launchChanged);
  const account = session?.accountId && profiles.some((p) => p.id === session.accountId) ? session.accountId : NONE;

  // A field starts from the stored value again whenever the stored value changes (a rename from the header, an undo).
  // The three groups stand 20 px apart, each row of a group 8 px from the next.
  return (
    <div className="grid grid-cols-1 gap-5">
      {session && <LiveStatus nodeId={nodeId} session={session} />}
      <Rows>
        <Row label={t.name} htmlFor={ids.name}>
          <div className="flex items-center gap-1">
            <Input
              id={ids.name}
              key={`name:${name}`}
              aria-label={t.name}
              defaultValue={name}
              onBlur={(e) => commitName(e.currentTarget)}
              onKeyDown={endEdit(name)}
              className={cn(FIELD, "min-w-0 flex-1")}
            />
            {!fleet && <CommandIconButton id="terminal.duplicate" ctx={commandContext} onMouseDown={keepCanvasFocus} />}
            <CommandIconButton id={fleet ? "fleet.remove" : "terminal.close"} ctx={commandContext} onMouseDown={keepCanvasFocus} />
          </div>
        </Row>
        {claude && !chat && <RemoteRow nodeId={nodeId} wanted={session.remoteControl === true} running={running} />}
        {!fleet && session && offersAutonomy(session) && <AutonomousRow nodeId={nodeId} on={session.autonomous === true} />}
        {!fleet && session && offersManager(session) && <ManagerRow nodeId={nodeId} on={session.coordinator === true} />}
        {/* The model router is not here: a Fleet's is its mission panel's labelled row, a terminal's is in its foot, beside Link. */}
      </Rows>
      {session && (
        <div role="group" aria-labelledby={`${ids.model}-heading`} className="grid grid-cols-1 gap-3">
          {/* A heading, not one more label: the section label's step and weight, in the primary ink, where the rows' labels are the second. */}
          <p id={`${ids.model}-heading`} className="dp-label text-dp-text">
            {t.runsWith}
          </p>
          <Rows>
            {/* The agent preset it starts from: its settings first, this panel's on top of them. There before its repo has one: the row is where one is made. */}
            {takesPresets && !fleet && (session.presetId || (!session.role && !session.extras)) && (
              <PresetRow nodeId={nodeId} session={session} presets={presetChoices} projectId={repo.projectId} onChoose={(presetId) => setLaunch({ presetId, presetMissing: undefined })} />
            )}
            {agent && takes("model") && (
              <Row label={t.model} htmlFor={ids.model} note={claude ? <RunningModel nodeId={nodeId} running={running} /> : models.state === "error" ? <span data-models-error>{t.modelsFailed(models.message.split(/\r?\n/)[0])}</span> : undefined}>
                {claude ? (
                  <ModelSelect id={ids.model} value={session.model} own={preset?.model ? t.fromPreset(modelLabel(preset.model)) : ownModel} onChange={(model) => setLaunch({ model })} />
                ) : models.state === "ready" ? (
                  <ListedModelSelect id={ids.model} value={session.model} own={preset?.model ? t.fromPreset(preset.model) : ownModel} models={models.models} onChange={(model) => setLaunch(modelChange(latestSession(nodeId), model, models.models))} />
                ) : listsModels && models.state === "loading" ? (
                  <p className="text-xs leading-7 text-dp-text-3">{t.modelsLoading}</p>
                ) : (
                  <ModelNameField id={ids.model} key={`model:${session.model ?? ""}`} value={session.model} placeholder={preset?.model ? t.fromPreset(preset.model) : ownModel} onChange={(model) => setLaunch({ model })} />
                )}
              </Row>
            )}
            {chat && <ChatRuns nodeId={nodeId} session={session} />}
            {agent && takes("effort") && (
              <EffortRow nodeId={nodeId} session={session} running={running} pending={restartPending} preset={preset} defaults={defaults} models={listsModels ? models : null} onChange={(effort) => setLaunch({ effort })} />
            )}
            {/* How Claude answers: its output style, for an agent's session (a Fleet's and a Manager's roles say how they answer). */}
            {!fleet && takesOutputStyle(session) && (
              <OutputStyleRow
                id={ids.outputStyle}
                value={session.outputStyle}
                defaults={defaults}
                pluginsOn={{ choice: session.extensions, picked: (session.extras ?? (preset ? presetAsExtras(preset) : undefined))?.plugins }}
                onChange={(outputStyle) => setLaunch({ outputStyle })}
              />
            )}
            {agent && takes("permission") && !fleet && (
              <Row label={t.permission} htmlFor={ids.permission} note={(session.permission ?? preset?.permission) && permissionHelp[(session.permission ?? preset?.permission)!]}>
                {/* None given: the CLI as the user set it up. A mission's agent keeps its mission's choice, and its push block. */}
                <Choice
                  id={ids.permission}
                  label={t.permission}
                  value={session.permission ?? NONE}
                  options={[{ value: NONE, label: preset?.permission ? t.fromPreset(t.permissions[preset.permission]) : t.ownSettings(cli) }, ...PERMISSIONS.map((p) => ({ value: p, label: t.permissions[p] }))]}
                  disabled={lock === "mission"}
                  onChange={(permission) => setLaunch({ permission: permission === NONE ? undefined : (permission as Permission) })}
                />
              </Row>
            )}
            {claude && !fleet && !chat && profiles.length > 0 && (
              <Row label={t.account} htmlFor={ids.account}>
                <AccountSelect id={ids.account} value={account} disabled={lock === "mission"} onChange={setAccount} />
              </Row>
            )}
            {/* A sub-agent's: what its spawner picked, on Claude or Codex; read at each launch, never edited here. */}
            {session.extras && <PickedRow extras={session.extras} />}
            <Row label={t.folder} note={folderNote}>
              {folderMove && <FolderMoveNotice move={folderMove} onRestart={restart} />}
              {chat ? <FolderPath cwd={session.cwd} /> : <FolderField nodeId={nodeId} session={session} lock={lock} />}
            </Row>
            {!chat && (
              <Row label={t.shell} htmlFor={ids.shell}>
                <ShellSelect id={ids.shell} value={session.shell} shells={shellsFor(session.agent, shells)} onChange={(shell) => setLaunch({ shell })} />
              </Row>
            )}
            {session.agent === "custom" && (
              <Row label={t.command} htmlFor={ids.command}>
                <Input
                  id={ids.command}
                  key={`command:${session.command}`}
                  aria-label={t.command}
                  defaultValue={session.command}
                  placeholder="npm run dev"
                  onBlur={(e) => commitCommand(e.currentTarget.value)}
                  onKeyDown={endEdit(session.command)}
                  className={cn(FIELD, "font-mono")}
                />
              </Row>
            )}
          </Rows>
        </div>
      )}
      {/* The other launch settings' offer; a move's is the Folder row's, which restarts with them all. */}
      {restartPending && !folderMove && !chat && (
        <div className="flex items-center justify-between gap-3 border-t border-dp-line pt-3">
          <p data-restart-line className="min-w-0 py-1.5 text-xs leading-4 break-words text-dp-text">{restartLine}</p>
          <Button type="button" variant="secondary" size="sm" onMouseDown={keepCanvasFocus} onClick={() => restartNow(nodeId)} className={SIDE_BUTTON}>
            <RotateCw className="size-3.5" />
            {t.restartNow}
          </Button>
        </div>
      )}
      {/* What its CLI does not do, one fold at the panel's end: a Fleet's panel is its mission's, not the CLI's. */}
      {session && !fleet && !chat && <NotOnFold agent={session.agent} />}
    </div>
  );
}

/**
 * What a chat runs with, its engine's: its model and effort, from its next turn on, and its permissions (the chat's mode,
 * the composer's own: a stricter one counts at once, a looser one waits for its next turn). Each is sent to the engine as
 * the chat's own pickers send it (`@/engine/chatCommands`, `@/engine/chatModePicker`).
 */
function ChatRuns({ nodeId, session }: { nodeId: string; session: TerminalPayload }) {
  const t = useMessages(canvasMessages).selection;
  const m = useMessages(chatMessages).mode;
  const ids = { model: useId(), mode: useId() };
  // The mode the engine has for it, read again with its thread (the chat's own card reads it so).
  const threadMode = useStore(shellStore, () => chatModeOf(nodeId));
  const engine = session.engine;
  if (!engine) return null;
  const { mode, nextMode } = modesShown(threadMode, engine.next);
  const known = MODEL_CHOICES.some((choice) => choice.model === engine.model);
  const models = known ? MODEL_CHOICES : [{ model: engine.model, modelLabel: modelLabel(engine.model) }, ...MODEL_CHOICES];
  const levels = effortLevelsShown(null, engine.model, false);
  const effort = levels.find((level) => level === engine.effort);
  const failed = (text: string) => (done: boolean) => void (done || toastError(text));
  return (
    <>
      <Row label={t.model} htmlFor={ids.model}>
        <Choice
          id={ids.model}
          label={t.model}
          value={engine.model}
          options={models.map((choice) => ({ value: choice.model, label: choice.modelLabel }))}
          onChange={(model) => void setChatModel(nodeId, model).then(failed(t.chatModelFailed))}
        />
      </Row>
      <Row label={t.effort} note={!effort && <span data-effort-own="unknown">{t.effortAutoHint}</span>}>
        <EffortSlider key={nodeId} levels={levels} value={effort} onChange={(level) => void setChatEffort(nodeId, level).then(failed(t.chatModelFailed))} />
      </Row>
      <Row label={t.permission} htmlFor={ids.mode} note={nextMode ? m.then(m.names[mode], m.names[nextMode]) : m.does[mode].join(". ")}>
        <Choice
          id={ids.mode}
          label={t.permission}
          value={nextMode ?? mode}
          options={CHAT_MODES.map((one) => ({ value: one, label: m.names[one] }))}
          onChange={(next) =>
            void setChatMode(nodeId, next as ChatMode).then(failed(m.failed), (error: unknown) => toastError(m.failed, { error }))
          }
        />
      </Row>
    </>
  );
}

/** A chat's modes, from the loosest, as its composer lists them. */
const CHAT_MODES: readonly ChatMode[] = ["auto", "edits", "asks", "plan"];

/**
 * The agent preset the terminal starts from (Settings, Agent presets): its name, or "Preset deleted" when its repo no
 * longer has it (the launch went without one), with a way to the preset's section. Under it, what its last launch went
 * without, by name and why ("2 missing"). Nothing here edits the preset: the panel's settings act on top of it.
 */
function PresetRow({ nodeId, session, presets, projectId, onChoose }: { nodeId: string; session: TerminalPayload; presets: readonly AgentPreset[]; projectId: string | null; onChoose: (presetId: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const words = useMessages(agentPresetsMessages).missing;
  const loading = useMessages(canvasMessages).loading;
  const { preset, deleted } = useTerminalPreset(nodeId, session);
  const reported = session.presetMissing ?? [];
  const gone = deleted || reported.some((item) => item.kind === "preset");
  const missing = reported.filter((item) => item.kind !== "preset");
  const id = useId();
  // What stands under the choice: what a preset chosen does here, that the one it named is gone, or that its repo has none yet.
  const about = gone ? t.presetDeleted : session.presetId ? t.presetNote : presets.length === 0 ? t.presetNoneYet(AGENTS[session.agent].label) : null;
  /**
   * "New": a blank preset of the repo for this terminal's CLI, opened in Settings with its name ready to type (the
   * Presets pop-up's own way). The terminal is not given it: an empty preset would switch everything off; it is chosen
   * here once it holds something.
   */
  const creating = useRef(false);
  const createPreset = async () => {
    if (!projectId || creating.current) return;
    creating.current = true;
    try {
      const made = await createBlankPreset(projectId, session.agent);
      if (made) showFreshPreset(projectId, made.id);
    } finally {
      creating.current = false;
    }
  };
  return (
    <Row
      label={t.preset}
      noteId={`${id}-note`}
      note={
        (about || missing.length > 0) && (
        <>
          {about && <span className="block">{about}</span>}
          {missing.length > 0 && (
            <span data-preset-missing className="mt-1 flex flex-col gap-0.5">
              <span className="flex items-center gap-1 text-dp-text-2">
                <TriangleAlert aria-hidden className="size-3 shrink-0 text-dp-wait" />
                {t.presetMissing(missing.length)}
              </span>
              {missing.map((item) => (
                <span key={`${item.kind}:${item.name}`} data-missing-item={item.name} className="block break-words">
                  <span className="font-mono text-dp-text-2">{item.name}</span> · {missingText(item, words)}
                  {/* A plugin this PC lacks offers Claude's own install, in a terminal in plain sight. */}
                  {item.kind === "plugin" && item.reason === "notInstalled" && canInstallPlugin(item.name) && (
                    <Hint label={words.installPluginLabel(item.name)}>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        aria-label={words.installPluginLabel(item.name)}
                        onMouseDown={keepCanvasFocus}
                        onClick={() => void installPresetPlugin(item.name)}
                        className={cn("mt-0.5 flex", SIDE_BUTTON)}
                      >
                        {words.installPlugin}
                      </Button>
                    </Hint>
                  )}
                </span>
              ))}
            </span>
          )}
        </>
        )
      }
    >
      <div className="flex h-7 min-w-0 items-center gap-1">
        {/* The repo's presets and none: a change is a launch setting, so the panel offers its restart as for any other. */}
        <Select value={gone ? "" : (session.presetId ?? NONE)} onValueChange={(next) => next !== (session.presetId ?? NONE) && onChoose(next === NONE ? undefined : next)}>
          <SelectTrigger id={`${id}-preset`} size="sm" aria-label={t.preset} data-preset={gone ? "deleted" : (session.presetId ?? "none")} className={CHOICE}>
            <SelectValue placeholder={t.presetChooseAnother}>{!gone && (session.presetId ? (preset?.name ?? loading) : t.presetNone)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>{t.presetNone}</SelectItem>
            {presets.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* Edit opens the preset this one names, not the first of the list. Nothing to edit once it is gone or none. */}
        {!gone && session.presetId && projectId && (
          <Button type="button" variant="secondary" size="sm" onMouseDown={keepCanvasFocus} onClick={() => showPreset(projectId, session.presetId!)} className={SIDE_BUTTON}>
            {t.editPreset}
          </Button>
        )}
        {/* None chosen: the way to make one, in Settings. A terminal whose project is not found has nowhere to keep it. */}
        {(gone || !session.presetId) && projectId && (
          <Hint label={t.presetNewLabel}>
            <Button type="button" variant="secondary" size="sm" aria-label={t.presetNewLabel} onMouseDown={keepCanvasFocus} onClick={() => void createPreset()} className={SIDE_BUTTON}>
              {t.presetNew}
            </Button>
          </Hint>
        )}
      </div>
    </Row>
  );
}

/** A sub-agent's skills, MCP servers and plugins, as its spawner picked them with spawn_agent: one line per kind picked. */
function PickedRow({ extras }: { extras: SubagentExtras }) {
  const t = useMessages(canvasMessages).selection;
  const kinds = EXTRA_KINDS.filter((kind) => extras[kind] !== undefined);
  if (kinds.length === 0) return null;
  return (
    <Row label={t.extras} note={t.extrasNote}>
      <p data-extras className="text-xs leading-7 break-words text-dp-text-2">
        {kinds.map((kind) => (
          <span key={kind} className="block leading-5 first:pt-1">
            {t.extrasKinds[kind]}: {extras[kind]?.length ? extras[kind].join(", ") : t.extrasNone}
          </span>
        ))}
      </p>
    </Row>
  );
}

/** The rows of a group, 8 px apart: each row a block of its own, so a note stays with its row. */
function Rows({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-2">{children}</div>;
}

/**
 * One setting: its label in a column of labels (72 px, the longest of them, "Output style" and "Permissions", whole at
 * 12 px), its control beside it, and under both, the panel's whole width, a quiet line when there is something to know
 * (`noteId`: what the control is described by). Whole width, a note keeps to a line or two: the rows keep one rhythm.
 */
function Row({ label, htmlFor, note, noteId, children }: { label: string; htmlFor?: string; note?: ReactNode; noteId?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1">
      <label htmlFor={htmlFor} className="truncate text-xs leading-7 text-dp-text-2">
        {label}
      </label>
      <div className="grid min-w-0 grid-cols-1 gap-1">{children}</div>
      {note && (
        <p id={noteId} className="col-span-2 text-xs leading-4 text-dp-text-3">
          {note}
        </p>
      )}
    </div>
  );
}

/**
 * A step's segment in the status card: what is done in the muted ink, what is under way half drawn in the primary
 * one, what is to come an empty slot, what failed in the danger colour. Read as the sentence beside it, never alone.
 */
const SEGMENT: Partial<Record<string, string>> = { fait: "bg-dp-text-3", echec: "bg-dp-danger" };

/**
 * Where the agent stands now, in one quiet card at the top of General: its dot and word, the same as its header's or
 * its foot's (the tooltip says for how long), and while Claude runs, what its status line last said it spent. Then
 * the step under way, as a thin bar of one segment a step, and its last report, in the second ink: what it said,
 * never louder than the settings under it.
 */
function LiveStatus({ nodeId, session }: { nodeId: string; session: TerminalPayload }) {
  const t = useMessages(canvasMessages).selection;
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const usage = useNodeSession(nodeId);
  const fleet = useNodes((s) => s.nodes[nodeId]?.kind === "fleet");
  const running = status.state === "running";
  const steps = session.steps ?? [];
  const current = steps.findIndex((step) => step.state === "en_cours");
  const done = steps.filter((step) => step.state === "fait").length;
  // The sentence a screen reader hears; the eye gets the step's title, its place ("2 of 3") and the bar.
  const stepLine = current >= 0 ? t.step(current + 1, steps.length, steps[current].title) : steps.length > 0 ? t.stepsDone(done, steps.length) : null;
  const report = session.lastReport;
  const facts = running && usage ? [t.tokens(formatTokens(usage.inputTokens + usage.outputTokens)), usage.contextPercent !== null && t.context(Math.round(usage.contextPercent))].filter(Boolean).join(" · ") : "";
  return (
    <div role="group" aria-label={t.status} className="grid grid-cols-1 gap-3 rounded-lg border border-dp-line bg-dp-field p-3">
      <div className="flex h-5 items-center justify-between gap-3">
        {fleet ? (
          <FleetStatusPill nodeId={nodeId} status={status} activity={activity} indigo={AGENTS[session.agent].tint === INDIGO} />
        ) : (
          <StatusPill status={status} activity={activity} indigo={AGENTS[session.agent].tint === INDIGO} report={report?.status} shell={session.agent === "shell"} />
        )}
        {facts && <span className="min-w-0 truncate text-xs text-dp-text-3 tabular-nums">{facts}</span>}
      </div>
      {stepLine && (
        <div className="grid gap-1.5">
          <p data-step className="sr-only">
            {stepLine}
          </p>
          <div aria-hidden className="flex items-baseline justify-between gap-3 text-xs leading-4">
            <span className="min-w-0 truncate text-dp-text-2">{current >= 0 ? steps[current].title : stepLine}</span>
            {current >= 0 && <span className="shrink-0 text-dp-text-3 tabular-nums">{t.stepOf(current + 1, steps.length)}</span>}
          </div>
          <div aria-hidden data-step-bar className="flex gap-1">
            {steps.map((step, index) => (
              <span key={index} className={cn("relative h-1 min-w-0 flex-1 overflow-hidden rounded-sm", SEGMENT[step.state] ?? "bg-dp-line-strong/40")}>
                {step.state === "en_cours" && <span className="absolute inset-y-0 left-0 w-1/2 bg-dp-text" />}
              </span>
            ))}
          </div>
        </div>
      )}
      {report && (
        <div data-report-summary className="flex flex-col gap-1">
          <span className="text-xs text-dp-text-3">{t.lastReport}</span>
          {/* The agent's own words, drawn (Markdown or OpenUI Lang), in a native scroller that stops the panel from growing.
              In the second ink: the renderer's block sets the primary one, so its own box is reached (`[&>div]`). */}
          <div className="max-h-32 overflow-y-auto">
            <GeneratedText text={report.ui ?? report.summary} compact className="[&>div]:text-dp-text-2" />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * What a Claude terminal in `cwd`, with its profile, starts on when its launch names no model, read when the
 * panel opens, again when its folder or profile changes and at each start. Undefined until it is known.
 */
function useLaunchDefaults(cwd: string | undefined, accountId: string | undefined, running: boolean): ClaudeLaunchDefaults | undefined {
  const accountsLoaded = useAccounts((s) => s.loaded);
  const configDir = useAccounts((s) => (accountId ? s.profiles.find((p) => p.id === accountId)?.configDir : undefined));
  const ready = Boolean(cwd) && (!accountId || accountsLoaded);
  const place = `${cwd}\n${configDir ?? ""}`;
  const [result, setResult] = useState<{ place: string; defaults: ClaudeLaunchDefaults } | null>(null);
  useEffect(() => {
    if (cwd && !ready) void loadAccounts();
  }, [cwd, ready]);
  useEffect(() => {
    if (!ready || !cwd) return;
    let live = true;
    // Nothing read (no Claude folder, a refused profile): Claude's default is all that can be said.
    const settle = (defaults: ClaudeLaunchDefaults) => live && setResult({ place, defaults });
    claudeLaunchDefaults(cwd, configDir).then(settle, () => settle({}));
    return () => {
      live = false;
    };
  }, [ready, place, cwd, configDir, running]);
  // Read again at each start: until that answer, what the last read of the same folder and profile said stands,
  // so a restart never blanks the model's name and the effort's level for a moment.
  return result?.place === place ? result.defaults : undefined;
}

/**
 * The model the next launch gets with no `--model`, named rather than called a default: while the session
 * runs on Claude's own pick, the model its status line reports; otherwise the `model` its settings give,
 * else the plan's default.
 */
function useOwnModelLabel(nodeId: string, session: TerminalPayload | undefined, running: boolean, defaults: ClaudeLaunchDefaults | undefined): string {
  const t = useMessages(canvasMessages).selection;
  const claude = session?.agent === "claude";
  const usage = useNodeSession(nodeId);
  const started = useStartedLaunch(nodeId, session);
  const fromSettings = defaults?.model;
  // Another CLI: its own pick, which only that CLI knows.
  if (session && !claude) return t.ownModel.cli(AGENTS[session.agent].label);
  // Only a session started without `--model` runs Claude's own pick.
  const reported = running && started?.model === "" ? usage?.model?.name : undefined;
  if (reported) return fromSettings ? t.ownModel.settings(reported) : t.ownModel.plan(reported);
  return fromSettings ? t.ownModel.settings(settingsModelLabel(fromSettings)) : t.ownModel.planOnly;
}

/** While Claude runs: the model its status line says it uses now (it may be another than the one chosen, after /model). */
function RunningModel({ nodeId, running }: { nodeId: string; running: boolean }) {
  const t = useMessages(canvasMessages).selection;
  const usage = useNodeSession(nodeId);
  if (!running || !usage?.model) return null;
  return <span data-running-model>{t.runningModel(usage.model.name)}</span>;
}

/** An effort level as the panel names it; a level of another Claude version as Claude sent it. */
const effortName = (efforts: Record<EffortLevel, string>, level: string) => {
  const known = readEffort(level);
  return known ? efforts[known] : level;
};

/** A Claude model id's version, to tell the newer of two of one family: `claude-fable-5-2` is 5 then 2. */
const versionOf = (model: string): [number, number] => {
  const id = /-(\d+)-(\d+)$/.exec(model);
  return id ? [Number(id[1]), Number(id[2])] : [0, 0];
};

/** A model as Claude's settings name it, as the id its own settings are kept under: an id as it is, an alias ("opus", "opus[1m]") as its family's newest model. */
function settingsModelId(name: string): string {
  const bare = name.replace(/\[[^\]]*\]$/, "");
  if (bare.startsWith("claude-")) return bare;
  const family = MODEL_CHOICES.map((choice) => choice.model).filter((model) => model.startsWith(`claude-${bare.toLowerCase()}-`));
  const newest = family.reduce<string | undefined>((best, model) => {
    if (!best) return model;
    const [a, b] = [versionOf(best), versionOf(model)];
    return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? model : best;
  }, undefined);
  return newest ?? bare;
}

/** The level Claude's settings give a session on `model` (none named: the model they give): that model's own, else the one for every model. */
function settingsEffort(defaults: ClaudeLaunchDefaults | undefined, model: string | undefined): EffortLevel | undefined {
  const name = model ?? defaults?.model;
  const own = name ? (defaults?.modelEfforts?.[name] ?? defaults?.modelEfforts?.[settingsModelId(name)]) : undefined;
  return readEffort(own ?? defaults?.effort);
}

/** The level in force where the terminal names none, and where it comes from: its preset, what its session reports, or its CLI's settings. */
interface OwnEffort {
  level: EffortLevel;
  from: "preset" | "running" | "settings";
}

/**
 * The level a terminal that names none runs at, when it can be told: its preset's, else the one its running session
 * reports in its status line (not while a change waits for its restart: that level is the old process's), else the
 * one Claude's settings give its model. Only ever shown: nothing of it is stored, so it changes no launch.
 */
function ownEffortOf(session: TerminalPayload, preset: AgentPreset | undefined, reported: EffortLevel | undefined, pending: boolean, defaults: ClaudeLaunchDefaults | undefined): OwnEffort | undefined {
  if (preset?.effort) return { level: preset.effort, from: "preset" };
  if (reported && !pending) return { level: reported, from: "running" };
  const settings = session.agent === "claude" ? settingsEffort(defaults, session.model ?? preset?.model ?? undefined) : undefined;
  return settings ? { level: settings, from: "settings" } : undefined;
}

/**
 * The effort slider's track, drawn here rather than in the shared slider: a 2 px line in the field's hairline, the part
 * up to the thumb in the second ink, and each stop a short tick across the line, where the shared slider cuts its 4 px
 * track into blocks that read as broken.
 */
const EFFORT_TRACK = cn(
  "[&_[data-slot=slider-track]]:h-0.5 [&_[data-slot=slider-track]]:overflow-visible [&_[data-slot=slider-track]]:bg-dp-line-strong",
  "[&_[data-slot=slider-range]]:bg-dp-text-2",
  "[&_[data-slot=slider-notch]]:-top-0.5 [&_[data-slot=slider-notch]]:h-1.5 [&_[data-slot=slider-notch]]:w-px [&_[data-slot=slider-notch]]:bg-dp-text-3",
);

/**
 * The effort, on a slider of `levels`, lightest first, after a first stop that names none (Auto: no flag, the level
 * is the CLI's). The thumb rests on the level chosen here, filled; with none chosen, on the level in force (`own`),
 * hollow, and on Auto only when that level cannot be told. Dropped on Auto, a chosen level is handed back: the thumb
 * goes to the level in force. It follows a drag at once; the level is stored when the drag or the key ends, once.
 */
function EffortSlider({ levels, value, own, fromPreset = false, onChange }: { levels: readonly EffortLevel[]; value: EffortLevel | undefined; own?: EffortLevel; fromPreset?: boolean; onChange: (effort: EffortLevel | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const stopOf = (level: EffortLevel | undefined) => (level ? levels.indexOf(level) + 1 : 0);
  const rest = stopOf(value) || stopOf(own);
  // Where a drag has the thumb, until it ends. Radix says nothing at the end of a drag that comes back to the stop it
  // left, so the pointer's release ends it too, and so does any change of where the thumb rests (an undo, another
  // model, a new report): the thumb never stays where a drag left it.
  const [moving, setMoving] = useState<number | null>(null);
  const [seen, setSeen] = useState(rest);
  if (seen !== rest) {
    setSeen(rest);
    setMoving(null);
  }
  const endDrag = () => queueMicrotask(() => setMoving(null));
  const shown = moving ?? rest;
  const levelAt = (stop: number): EffortLevel | undefined => (stop > 0 ? levels[stop - 1] : undefined);
  const nameAt = (stop: number) => {
    const level = levelAt(stop);
    // The first stop gives no level of its own: the preset's, when it names one.
    return level ? t.efforts[level] : fromPreset ? t.effortPreset : t.effortAuto;
  };
  return (
    <div className="flex h-7 min-w-0 items-center gap-3">
      <Slider
        min={0}
        max={levels.length}
        step={1}
        notched
        value={[shown]}
        thumbLabel={t.effort}
        valueText={nameAt(shown)}
        data-effort-set={value ? "here" : "own"}
        thumbClassName={cn("size-3.5", value && "border-dp-text bg-dp-text")}
        onValueChange={([stop]) => setMoving(stop)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onValueCommit={([stop]) => {
          // Radix reports a key's step after committing it: the drag is over once both have been heard.
          endDrag();
          const next = levelAt(stop);
          if (next !== value) onChange(next);
        }}
        className={cn("min-w-0 flex-1", EFFORT_TRACK)}
      />
      {/* A slot as wide as the longest level ("Extra high"), so the track never moves as the name changes. */}
      <span data-effort aria-hidden className="w-18 shrink-0 truncate text-(length:--text-ui) text-dp-text">
        {nameAt(shown)}
      </span>
    </div>
  );
}

/** One of the panel's selects: its options by value and label. */
function Choice(props: { id: string; label: string; value: string; options: readonly { value: string; label: string }[]; disabled?: boolean; onChange: (value: string) => void }) {
  const { id, label, value, options, disabled, onChange } = props;
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => next !== value && onChange(next)}>
      <SelectTrigger id={id} size="sm" aria-label={label} className={CHOICE}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A model chosen: and the effort kept only while the new model takes it. */
function modelChange(current: TerminalPayload | undefined, model: string | undefined, models: readonly ModelChoice[]): Partial<TerminalPayload> {
  const effort = current?.effort;
  return effort && !levelsOf(models, model).includes(effort) ? { model, effort: undefined } : { model };
}

/**
 * The effort row: Claude's slider over its five levels; for a CLI that lists its models, a slider over the levels its
 * model takes (none to choose while the list is on its way, a model takes none, or none is chosen and no level suits every
 * model), and no row where the list could not be read or came back empty. Under it: where the level comes from when the
 * terminal names none, and the level its running session reports whenever that is another than the one shown (after
 * /effort, or while a change waits for its restart).
 */
function EffortRow({
  nodeId,
  session,
  running,
  pending,
  preset,
  defaults,
  models,
  onChange,
}: {
  nodeId: string;
  session: TerminalPayload;
  running: boolean;
  /** A launch setting changed since its process started: what it reports is the old process's until it restarts. */
  pending: boolean;
  preset: AgentPreset | undefined;
  /** What Claude's settings give a launch that names no effort; undefined for another CLI, or before they are read. */
  defaults: ClaudeLaunchDefaults | undefined;
  /** The model list of a CLI that has one; null for a CLI whose levels are fixed (Claude's). */
  models: ModelsRead | null;
  onChange: (effort: EffortLevel | undefined) => void;
}) {
  const t = useMessages(canvasMessages).selection;
  const usage = useNodeSession(nodeId);
  // Where Codex's own sub-agents are off (a Fleet's and a Manager's, and every session's while sub-agents open as terminals), Ultra hands the work to them: never on its slider.
  const terminals = useSubagentSettings((state) => state.terminals);
  // Levels that belong to a model nobody could list: nothing to set.
  if (models?.state === "error" || models?.state === "none") return null;
  const noUltra = ownAgentsOff(session, terminals);
  const levels = effortLevelsShown(models, session.model, !noUltra);
  if (levels.length === 0) {
    const why = models?.state === "loading" ? t.modelsLoading : session.model ? t.effortNoLevels : t.effortNeedsModel;
    return (
      <Row label={t.effort}>
        <p data-effort-none className="text-xs leading-7 text-dp-text-3">
          {why}
        </p>
      </Row>
    );
  }
  const cli = AGENTS[session.agent].label;
  // What its session says it runs at now, as it words it: a level of another version is still said, never placed.
  const reported = running ? (usage?.effort ?? undefined) : undefined;
  const known = ownEffortOf(session, preset, readEffort(reported), pending, defaults);
  // A level its slider has no stop for is not one the thumb can rest on.
  const own = !session.effort && known && levels.includes(known.level) ? known : undefined;
  const rests = session.effort ?? own?.level;
  return (
    <Row
      label={t.effort}
      note={
        <>
          {!session.effort && <span data-effort-own={own?.from ?? "unknown"}>{own ? (own.from === "preset" ? t.effortFromPreset : own.from === "running" ? t.effortOwn(cli) : t.effortFromSettings(cli)) : t.effortAutoHint}</span>}
          {reported && reported !== rests && (
            <span data-running-effort className="block">
              {t.runningEffort(effortName(t.efforts, reported))}
            </span>
          )}
          {noUltra && effortLevelsShown(models, session.model).includes("ultra") && <span data-ultra-off className="block">{t.ultraOff}</span>}
        </>
      }
    >
      {/* One per node: a drag under way never carries over to the next terminal selected. */}
      <EffortSlider key={nodeId} levels={levels} value={session.effort} own={own?.level} fromPreset={Boolean(preset?.effort)} onChange={onChange} />
    </Row>
  );
}

/** The model of a CLI that lists its own: none (its own pick), or one of the list; a stored one off the list stays offered. */
function ListedModelSelect({ id, value, own, models, onChange }: { id: string; value: string | undefined; own: string; models: readonly ModelChoice[]; onChange: (model: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const listed = models.map((m) => ({ value: m.id, label: m.label }));
  const options = [{ value: NONE, label: own }, ...(value && !models.some((m) => m.id === value) ? [{ value, label: value }] : []), ...listed];
  return <Choice id={id} label={t.model} value={value ?? NONE} options={options} onChange={(next) => onChange(next === NONE ? undefined : next)} />;
}

/**
 * The model of a CLI whose models dummyPlane does not list, by its name as the CLI takes it (`-m`): empty is the CLI's own
 * pick. Saved when the field is left, once it is a name the launch would accept (`readCliModel`); else the field says so
 * and nothing is saved.
 */
function ModelNameField({ id, value, placeholder, onChange }: { id: string; value: string | undefined; placeholder: string; onChange: (model: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const [invalid, setInvalid] = useState(false);
  const commit = (input: HTMLInputElement) => {
    const typed = input.value.trim();
    const model = typed ? readCliModel(typed) : undefined;
    setInvalid(Boolean(typed) && !model);
    if (typed && !model) return;
    if (model !== value) onChange(model);
  };
  return (
    <>
      <Input
        id={id}
        aria-label={t.model}
        defaultValue={value ?? ""}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-invalid` : undefined}
        onBlur={(e) => commit(e.currentTarget)}
        onKeyDown={endEdit(value ?? "")}
        className={cn(FIELD, "font-mono")}
      />
      {invalid && (
        <p id={`${id}-invalid`} role="alert" className="text-xs leading-4 text-dp-danger">
          {t.modelNameInvalid}
        </p>
      )}
    </>
  );
}

/**
 * The `--model` of the next launch: none, the model Claude picks itself (`own` names it), or one of the
 * current family; a stored one off the list stays offered.
 */
function ModelSelect({ id, value, own, onChange }: { id: string; value: string | undefined; own: string; onChange: (model: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const known = !value || MODEL_CHOICES.some((choice) => choice.model === value);
  const models = known ? MODEL_CHOICES : [{ model: value, modelLabel: modelLabel(value) }, ...MODEL_CHOICES];
  const options = [{ value: NONE, label: own }, ...models.map((m) => ({ value: m.model, label: m.modelLabel }))];
  return <Choice id={id} label={t.model} value={value ?? NONE} options={options} onChange={(next) => onChange(next === NONE ? undefined : next)} />;
}

/** Claude Code's own output styles, as its settings name them (what Claude Code 2.1.345 lists beside `default`). */
const BUILT_IN_STYLES: readonly string[] = ["Concise", "Explanatory", "Learning", "Proactive"];
/** The name of Claude's standard style: chosen here, it puts it back over a style its settings give. */
const DEFAULT_STYLE = "default";

/** Under the output style: what the one chosen says of itself, a style of its folders or a plugin offered as one. */
function styleNote(value: string | undefined, defaults: ClaudeLaunchDefaults | undefined): string | undefined {
  if (!value) return undefined;
  const plugin = skillStylePlugin(value);
  if (plugin) return defaults?.answerStyles?.find((style) => style.plugin === plugin)?.description;
  return defaults?.outputStyles?.find((style) => style.name === value)?.description;
}

/** Which plugins are on for a terminal: its own choice, over its spawner's pick or its preset's, over the user's settings. */
interface PluginsOn {
  choice: ExtensionChoice | undefined;
  picked: readonly string[] | undefined;
}

/** Whether `plugin` is on for the terminal, given what the user's settings say of it. */
const pluginIsOn = (on: PluginsOn, plugin: string, bySettings: boolean | undefined): boolean => on.choice?.plugins?.[plugin] ?? (on.picked ? on.picked.includes(plugin) : bySettings === true);

/**
 * The output style row. Under the choice: what the style chosen says of itself, and each answer-style plugin that is
 * also switched on as a plugin for this terminal: its own hooks then answer its way whatever is chosen here, so the
 * row says it rather than read "Default" over a session that talks like a caveman.
 */
function OutputStyleRow(props: { id: string; value: string | undefined; defaults: ClaudeLaunchDefaults | undefined; pluginsOn: PluginsOn; onChange: (outputStyle: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const { id, value, defaults, pluginsOn } = props;
  const said = styleNote(value, defaults);
  const alsoOn = (defaults?.answerStyles ?? []).filter((style) => pluginIsOn(pluginsOn, style.plugin, style.pluginOn));
  return (
    <Row
      label={t.outputStyle}
      htmlFor={id}
      note={
        (said || alsoOn.length > 0) && (
          <>
            {said && <span className="block">{said}</span>}
            {alsoOn.map((style) => (
              <span key={style.plugin} data-style-plugin-on={style.plugin} className="block">
                {t.outputStylePluginOn(style.name)}
              </span>
            ))}
          </>
        )
      }
    >
      <OutputStyleSelect {...props} />
    </Row>
  );
}

/**
 * Claude's output style: none (its own settings', named when they give one, else its standard one), Claude Code's
 * own styles, those of the terminal's folders, those of the plugins that are on for it (Claude has a plugin's style
 * only then), and the installed plugins that are a style by themselves, whose rules its launch then tells the
 * session. The standard style by name is offered where its settings give another, which it then overrides; a stored
 * style off the list stays offered.
 */
function OutputStyleSelect({ id, value, defaults, pluginsOn, onChange }: { id: string; value: string | undefined; defaults: ClaudeLaunchDefaults | undefined; pluginsOn: PluginsOn; onChange: (outputStyle: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const own = defaults?.outputStyle && defaults.outputStyle !== DEFAULT_STYLE ? defaults.outputStyle : undefined;
  const pluginOn = (plugin: string | undefined, bySettings: boolean | undefined) => plugin === undefined || pluginIsOn(pluginsOn, plugin, bySettings);
  const custom = (defaults?.outputStyles ?? [])
    .filter((style) => style.name !== DEFAULT_STYLE && !BUILT_IN_STYLES.includes(style.name) && pluginOn(style.plugin, style.pluginOn))
    .map((style) => style.name);
  const answers = (defaults?.answerStyles ?? []).map((style) => ({ value: skillStyle(style.plugin), label: t.outputStylePlugin(style.name) }));
  const listed = [...BUILT_IN_STYLES, ...custom, ...answers.map((style) => style.value)];
  // A stored style off the list, as it is named: a plugin's ruleset by its plugin's name.
  const storedPlugin = skillStylePlugin(value);
  const stored = value && value !== DEFAULT_STYLE && !listed.includes(value) ? [{ value, label: storedPlugin ? t.outputStylePlugin(storedPlugin.split("@")[0]) : value }] : [];
  const options = [
    { value: NONE, label: own ? t.outputStyleOwn(own) : t.outputStyleDefault },
    ...(own || value === DEFAULT_STYLE ? [{ value: DEFAULT_STYLE, label: t.outputStyleDefaultOver }] : []),
    ...stored,
    ...[...BUILT_IN_STYLES, ...custom].map((name) => ({ value: name, label: name })),
    ...answers,
  ];
  return <Choice id={id} label={t.outputStyle} value={value ?? NONE} options={options} onChange={(next) => onChange(next === NONE ? undefined : next)} />;
}

/** The Claude profile of the next launch, or the default account. */
function AccountSelect({ id, value, disabled, onChange }: { id: string; value: string; disabled: boolean; onChange: (accountId: string | undefined) => void }) {
  const t = useMessages(canvasMessages).selection;
  const accounts = useMessages(accountsMessages);
  const profiles = useAccounts((s) => s.profiles);
  const options = [{ value: NONE, label: accounts.defaultName }, ...profiles.map((p) => ({ value: p.id, label: p.name }))];
  return <Choice id={id} label={t.account} value={value} options={options} disabled={disabled} onChange={(next) => onChange(next === NONE ? undefined : next)} />;
}

/** The shell of the next launch. The shells this machine has, and the one stored if it has gone. */
function ShellSelect({ id, value, shells, onChange }: { id: string; value: ShellKind; shells: readonly ShellKind[]; onChange: (shell: ShellKind) => void }) {
  const t = useMessages(canvasMessages).selection;
  const choices = shells.includes(value) ? shells : [value, ...shells];
  return <Choice id={id} label={t.shell} value={value} options={choices.map((shell) => ({ value: shell, label: SHELL_LABELS[shell] }))} onChange={(shell) => onChange(shell as ShellKind)} />;
}

/** What its box says of Remote Control: its state, or nothing while it is simply off. */
function remoteState(link: RemoteLink | undefined, wanted: boolean, running: boolean, states: { on: string; connecting: string; pending: string; requested: string; nextStart: string }): string | null {
  if (link?.state === "on") return states.on;
  if (link?.state === "connecting") return states.connecting;
  if (link?.state === "pending") return states.pending;
  if (link?.state === "error") return link.error ? remoteErrorText(link.error) : null;
  if (wanted) return running ? states.requested : states.nextStart;
  return null;
}

/**
 * Remote Control of the Claude session, the same switch as its header's phone: it applies to a running session at once.
 * Under its name, where it stands (an error in the danger colour); nothing while it is simply off.
 */
function RemoteRow({ nodeId, wanted, running }: { nodeId: string; wanted: boolean; running: boolean }) {
  const t = useMessages(canvasMessages).selection;
  const link = useRemoteLink(nodeId);
  const state = remoteState(link, wanted, running, t.remoteStates);
  return (
    <SwitchRow
      label={t.remoteControl}
      note={state}
      noteClassName={cn("break-words", link?.state === "error" ? "text-dp-danger" : "text-dp-text-2")}
      checked={wanted}
      onCheckedChange={(on) => switchRemote(nodeId, on)}
      data-remote-control=""
    />
  );
}

/**
 * At the top of the Folder row while a running terminal was moved: the folder its process still runs in, and
 * the restart that takes it to the new one. Nothing restarts without that click (or the toast's, the same).
 */
function FolderMoveNotice({ move, onRestart }: { move: FolderMove; onRestart: () => void }) {
  const t = useMessages(canvasMessages).selection;
  return (
    <div data-folder-move className="flex min-w-0 flex-col items-start gap-1.5 rounded-md border border-dp-line px-2 py-1.5">
      <p role="status" title={move.from} className="max-w-full truncate text-xs text-dp-text">
        {t.stillRunningIn(folderName(move.from))}
      </p>
      <Hint label={<span className="font-mono break-all">{move.to}</span>}>
        <Button type="button" size="sm" onMouseDown={keepCanvasFocus} onClick={onRestart} className="max-w-full text-xs">
          <RotateCw className="size-3.5" />
          <span className="truncate">{t.restartIn(folderName(move.to))}</span>
        </Button>
      </Hint>
    </div>
  );
}

/**
 * The folder of a terminal: its path, a copy of it and, unless it is fixed
 * (`FolderLock`), "Change…", which picks another one for the next launch. It
 * is said when it happens (`announceFolderMove`): a running terminal stays in
 * its folder until it restarts, with the restart offered; a Claude terminal
 * that moves starts a new conversation (Claude keeps each one with its folder).
 */
function FolderField({ nodeId, session, lock }: { nodeId: string; session: TerminalPayload; lock: FolderLock | null }) {
  const t = useMessages(canvasMessages).selection;
  const change = async () => {
    let picked: string | string[] | null;
    try {
      picked = await open({ directory: true, defaultPath: session.cwd || undefined, title: t.pickFolder });
    } catch (error) {
      toastError(t.pickFolderFailed, { error });
      return;
    }
    if (typeof picked !== "string") return;
    // The store as it is after the picker: a mission may have started while it was open.
    const current = latestSession(nodeId);
    if (!current || folderLockOf(nodeId, nodesStore.getState().nodes)) return;
    const patch = folderChange(current, picked, isRunning(nodeId));
    if (!patch?.cwd) return;
    updateSession(nodeId, patch);
    announceFolderMove(nodeId, current, patch.cwd);
  };

  return <FolderPath cwd={session.cwd} onChange={lock ? undefined : () => void change()} />;
}

/** A path up to its last name, its separator included: "D:/work/" of "D:/work/api". The whole path when it has one name. */
const parentOf = (path: string) => /^(.*[\\/])[^\\/]+[\\/]?$/.exec(path)?.[1] ?? "";

/**
 * The terminal's folder, where its sessions live. Cut from the start, so the
 * end of the path, the part that tells folders apart, stays in view; the whole
 * path on hover, and a copy of it. With `onChange`, a button picks another.
 */
function FolderPath({ cwd, onChange }: { cwd: string; onChange?: () => void }) {
  const t = useMessages(canvasMessages).selection;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copyPath = () =>
    void navigator.clipboard.writeText(cwd).then(
      () => setCopied(true),
      () => toastError(t.copyPathFailed),
    );

  return (
    <div className="flex h-7 items-center gap-1">
      {/* A field like the others, read only: the folder's glyph, its path and, inside, its copy. Never typed into. */}
      <div className={cn("flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md border pr-px pl-1.5", FIELD_LOOK)}>
        <Folder aria-hidden className="size-3.5 shrink-0 text-dp-text-3" />
        {/* rtl cuts the start; bdi keeps the path itself left to right, a leading "/" or "~" included. The folder's own
            name in the value's ink, where it leads to in the muted one: the name is what tells folders apart. */}
        <p data-folder title={cwd} className="min-w-0 flex-1 truncate text-(length:--text-ui) text-dp-text-3" style={{ direction: "rtl", textAlign: "left" }}>
          <bdi>
            {parentOf(cwd)}
            <span className="text-dp-text">{cwd.slice(parentOf(cwd).length)}</span>
          </bdi>
        </p>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={t.copyPath} onMouseDown={keepCanvasFocus} onClick={copyPath} className="size-5 text-dp-text-3 hover:text-dp-text">
              {copied ? <Check className="size-3.5" /> : <ClipboardCopy className="size-3.5" />}
            </Button>
          </TooltipTrigger>
          {/* The whole path under its name: the keyboard reaches it here, never the path's own native title. */}
          <TooltipContent side="bottom" sideOffset={6} className="max-w-xs flex-col items-start gap-0.5">
            <span>{copied ? t.pathCopied : t.copyPath}</span>
            <span data-folder-hint className="font-mono break-all">
              {cwd}
            </span>
          </TooltipContent>
        </Tooltip>
      </div>
      {onChange && (
        <Button type="button" variant="secondary" size="sm" aria-label={t.changeFolderLabel} onMouseDown={keepCanvasFocus} onClick={onChange} className={cn("px-2", SIDE_BUTTON)}>
          {t.changeFolder}
        </Button>
      )}
      <span role="status" className="sr-only">
        {copied ? t.pathCopied : ""}
      </span>
    </div>
  );
}
