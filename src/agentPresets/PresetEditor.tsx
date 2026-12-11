import { useId, useState, type ReactNode } from "react";
import { Copy, Trash2, TriangleAlert } from "lucide-react";
import { can, routedAgents } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import { effortLevelsShown, ownAgentsOff } from "@/agents/modelEfforts";
import { useSubagentSettings } from "@/app/subagentSettings";
import { canvasMessages } from "@/canvas/messages";
import { useAgentModels, type ModelsRead } from "@/canvas/useAgentModels";
import { ExtensionListView, folderName, Note, type ExtensionKind, type ExtensionLists } from "@/canvas/ExtensionList";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import type { Permission } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { MODEL_CHOICES, MODEL_ID, modelLabel, type EffortLevel } from "@/mission/router";
import { permissionHelpFor } from "@/canvas/permissionHelp";
import { GROUP_COLUMNS, SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { IconButton } from "@/shell/buttons";
import { CarriedServers } from "./CarriedServers";
import { canInstallPlugin, installPresetPlugin } from "./installPlugin";
import { Marks } from "./Marks";
import { agentPresetsMessages } from "./messages";
import { presetTakes } from "./parts";
import { PresetNotOn } from "./PresetNotOn";
import { MISSING_KIND, missingFor, missingText, presetRows, presetRowState, presetSwitch } from "./presetLists";
import { presetErrorText, savePreset } from "./save";
import { clearSaved } from "./savedStore";
import { SavedFooter } from "./SavedFooter";
import type { PresetError } from "./store";
import { PRESET_AGENTS, type AgentPreset, type PresetMissing } from "./types";

export type PresetTab = "general" | ExtensionKind | "instructions";
const ALL_KINDS: readonly ExtensionKind[] = ["skills", "plugins", "mcp", "agents"];

/** The lists a preset of this CLI has: the kinds it takes (Claude's four, Codex's three, none for the others). */
const kindsOf = (agent: AgentPreset["agent"]): ExtensionKind[] => ALL_KINDS.filter((kind) => presetTakes(agent, kind));
/** The tabs of a preset of this CLI: General, the lists it takes, and the instructions where it has them. */
const tabsOf = (agent: AgentPreset["agent"]): PresetTab[] => ["general", ...kindsOf(agent), ...(presetTakes(agent, "instructions") ? (["instructions"] as const) : [])];

/** Radix's Select holds no empty value: the choice of none (the router, Claude's own level, Claude's settings). */
const NONE = "none";
const PERMISSIONS: readonly Permission[] = ["ask", "edits", "work"];
/** A setting's control, at the right of its row: one width for all, as in the other sections. */
const CONTROL = "w-56";

/**
 * One preset, edited in place: its tabs (General; Skills, Plugins, MCP servers and Subagents, each item on or off;
 * Instructions), each change saved as it is made. A running terminal never changes: its next launch reads the preset,
 * and the restart offer it shows for any launch setting says so.
 */
export function PresetEditor(props: {
  projectId: string;
  preset: AgentPreset;
  isDefault: boolean;
  isSubagentDefault: boolean;
  /** The folder a terminal started from it would launch in: where its lists and what it misses are read. */
  cwd: string;
  lists: ExtensionLists;
  onRetryLists: () => void;
  missing: PresetMissing[] | null;
  /** Gives the name field the keyboard: a preset just created, once (`onFreshDone` when it is left). */
  fresh: boolean;
  onFreshDone: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMark: (mark: "default" | "subagent", on: boolean) => void;
}) {
  const { preset } = props;
  const t = useMessages(agentPresetsMessages);
  const [chosenTab, setTab] = useState<PresetTab>("general");
  const tabs = tabsOf(preset.agent);
  // A tab the CLI does not have (after the agent was changed): General.
  const tab = tabs.includes(chosenTab) ? chosenTab : "general";
  const kinds = kindsOf(preset.agent);
  const missingCount = countMissing(preset, kinds, props.lists, props.missing);
  return (
    // The next edit takes the footer's "Saved" away: its save says it again.
    <section aria-label={preset.name} data-preset-editor={preset.id} onInputCapture={() => clearSaved(preset.id)} className="@container/editor flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 pr-4 pl-6">
        <h4 title={preset.name} className="min-w-0 truncate text-sm font-medium text-dp-text">
          {preset.name}
        </h4>
        <Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />
        {missingCount > 0 && (
          <span data-missing-count className="flex shrink-0 items-center gap-1 text-xs text-dp-text-2">
            <TriangleAlert aria-hidden className="size-3.5 text-dp-wait" />
            {t.missing.count(missingCount)}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <IconButton label={t.duplicate} onClick={props.onDuplicate}>
            <Copy />
          </IconButton>
          <IconButton label={t.delete} onClick={props.onDelete} className="hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
            <Trash2 />
          </IconButton>
        </span>
      </header>
      <PanelTabs value={tab} onValueChange={(next) => setTab(next as PresetTab)} className="min-h-0 flex-1">
        {/* Line tabs never scroll, so they must fit: on a narrow editor (a 960 px window) a step closer, 414 px for six. */}
        <PanelTabsList look="line" className="mx-6 w-auto shrink-0 gap-3 @xl/editor:gap-4">
          {tabs.map((value) => (
            <PanelTabsTrigger key={value} value={value} data-preset-tab={value}>
              {t.tabs[value]}
            </PanelTabsTrigger>
          ))}
        </PanelTabsList>
        <PanelTabsContent value="general" className={PAGE}>
          <General {...props} />
        </PanelTabsContent>
        {kinds.map((kind) => (
          <PanelTabsContent key={kind} value={kind} className={PAGE}>
            <div className="flex max-w-2xl flex-col gap-4">
              <PresetKindList kind={kind} {...props} />
              {kind === "mcp" && presetTakes(preset.agent, "carried") && <CarriedServers projectId={props.projectId} preset={preset} missing={props.missing} />}
            </div>
          </PanelTabsContent>
        ))}
        {presetTakes(preset.agent, "instructions") && (
          <PanelTabsContent value="instructions" className={PAGE}>
            <Instructions projectId={props.projectId} preset={preset} />
          </PanelTabsContent>
        )}
      </PanelTabs>
      <SavedFooter presetId={preset.id} />
    </section>
  );
}

/** A tab's page: it scrolls as a whole, its fields keeping the room of their focus rings. */
const PAGE = "min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6";

/** How many of what a preset names its launch would go without: the launch's own count, else what the lists show missing. */
function countMissing(preset: AgentPreset, kinds: readonly ExtensionKind[], lists: ExtensionLists, missing: PresetMissing[] | null): number {
  if (missing) return missing.length;
  if (lists.state !== "ready") return 0;
  return kinds.reduce((sum, kind) => sum + presetRows(kind, lists.data[kind] ?? [], preset).missingNames.size, 0);
}

function General(props: Parameters<typeof PresetEditor>[0]) {
  const { projectId, preset } = props;
  const agent = preset.agent;
  const t = useMessages(agentPresetsMessages);
  const g = t.general;
  const sel = useMessages(canvasMessages).selection;
  const [nameError, setNameError] = useState<string | null>(null);
  const save = (patch: Parameters<typeof savePreset>[2]) => void savePreset(projectId, preset.id, patch);
  const commitName = async (input: HTMLInputElement) => {
    const name = input.value.trim();
    if (name === preset.name) {
      setNameError(null);
      return;
    }
    const refused: PresetError | null = await savePreset(projectId, preset.id, { name }, ["blankName", "nameTaken"]);
    setNameError(refused ? presetErrorText(refused) : null);
  };
  // A CLI that lists its models (Codex's catalog) names them here, and its effort levels follow the model chosen.
  const listsModels = agent !== "claude" && presetTakes(agent, "model") && can(agent, "modelList");
  const listed = useAgentModels(agent, props.cwd, listsModels && props.cwd !== "");
  const terminals = useSubagentSettings((state) => state.terminals);
  const levels = effortLevelsShown(listsModels ? listed : null, preset.model ?? undefined, !ownAgentsOff({ agent, role: undefined }, terminals));
  const withUltra = effortLevelsShown(listsModels ? listed : null, preset.model ?? undefined);
  return (
    // The form's columns (`GROUP_COLUMNS`): two groups side by side where the editor is wide, so the three fit a screen.
    <div className={GROUP_COLUMNS}>
      <SettingsGroup label={g.identity}>
        <SettingRow
          // Under its name, as wide as the card: a 224 px field at the right cut a long name (FORM-01).
          stacked
          label={g.name}
          hint={nameError ? <span role="alert" className="text-dp-danger">{nameError}</span> : g.nameHint}
          data-preset-name=""
          control={({ id, describedBy }) => (
            <Input
              id={id}
              // A rename elsewhere (a duplicate, an undo) puts the field back on the stored name.
              key={`name:${preset.id}:${preset.name}`}
              defaultValue={preset.name}
              autoFocus={props.fresh}
              onFocus={(e) => props.fresh && e.currentTarget.select()}
              aria-invalid={nameError !== null}
              aria-describedby={describedBy}
              onBlur={(e) => {
                // The keyboard was given once: a rename that remounts the field, or a return to the tab, leaves it where it is.
                if (props.fresh) props.onFreshDone();
                void commitName(e.currentTarget);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.currentTarget.value = preset.name;
                  setNameError(null);
                }
                if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
              }}
              className="h-8 w-full"
            />
          )}
        />
        <SettingRow
          label={g.agent}
          hint={g.agentHint}
          // The CLI it runs on: one of those that take a part of a preset. Another one clears the model and the effort,
          // which are the old CLI's; its lists stay named, and what the new CLI lacks is said at the foot.
          control={({ id, describedBy }) => (
            <span data-preset-agent={agent}>
              <Choice
                id={id}
                describedBy={describedBy}
                value={agent}
                options={PRESET_AGENTS.map((id) => ({ value: id, label: AGENTS[id].label }))}
                onChange={(value) => save({ agent: value as AgentPreset["agent"], model: null, effort: null })}
              />
            </span>
          )}
        />
      </SettingsGroup>
      <SettingsGroup label={g.launch}>
        {presetTakes(agent, "model") && (
          <SettingRow
            label={g.model}
            hint={preset.model ? undefined : routedAgents().includes(agent) ? g.modelHint : undefined}
            control={({ id, describedBy }) => <ModelControl id={id} describedBy={describedBy} preset={preset} listed={listsModels ? listed : null} onChange={(model) => save({ model })} />}
          />
        )}
        {presetTakes(agent, "effort") && (levels.length > 0 || (listsModels && listed.state === "ready")) && (
          <SettingRow
            label={g.effort}
            hint={levels.length > 0 && withUltra.includes("ultra") && !levels.includes("ultra") ? g.ultraOff : undefined}
            control={({ id, describedBy }) =>
              levels.length === 0 ? (
                <span id={id} data-effort-none className="text-xs text-dp-text-3">
                  {preset.model ? g.effortNoLevels : g.effortNeedsModel}
                </span>
              ) : (
                <Choice
                  id={id}
                  describedBy={describedBy}
                  value={preset.effort && levels.includes(preset.effort) ? preset.effort : NONE}
                  options={[{ value: NONE, label: g.effortOwn }, ...levels.map((level) => ({ value: level, label: sel.efforts[level] }))]}
                  onChange={(value) => save({ effort: value === NONE ? null : (value as EffortLevel) })}
                />
              )
            }
          />
        )}
        {presetTakes(agent, "permission") && (
          <SettingRow
            label={g.permission}
            hint={preset.permission ? permissionHelpFor(sel, agent)[preset.permission] : undefined}
            control={({ id, describedBy }) => (
              <Choice
                id={id}
                describedBy={describedBy}
                value={preset.permission ?? NONE}
                options={[{ value: NONE, label: g.permissionOwn }, ...PERMISSIONS.map((p) => ({ value: p, label: sel.permissions[p] }))]}
                onChange={(value) => save({ permission: value === NONE ? null : (value as Permission) })}
              />
            )}
          />
        )}
      </SettingsGroup>
      <SettingsGroup label={g.marks}>
        <ToggleRow label={g.isDefault} hint={t.defaultMarkHint} checked={props.isDefault} onCheckedChange={(on) => props.onMark("default", on)} data-preset-mark="default" />
        {/* spawn_agent hands Claude's presets alone to a sub-agent (`repo.ts`): another CLI's has no use for the mark, unless it holds it from before. */}
        {(agent === "claude" || props.isSubagentDefault) && (
          <ToggleRow
            label={g.isSubagentDefault}
            hint={t.subagentMarkHint}
            checked={props.isSubagentDefault}
            onCheckedChange={(on) => props.onMark("subagent", on)}
            data-preset-mark="subagent"
          />
        )}
      </SettingsGroup>
      <PresetNotOn agent={agent} />
    </div>
  );
}

/**
 * The model of a preset: Claude's own choices; a CLI that lists its models (Codex), its list; any other, a name typed,
 * checked as a launch checks it. "None" is the router's choice where the CLI is routed, else the CLI's own.
 */
function ModelControl({ id, describedBy, preset, listed, onChange }: { id: string; describedBy?: string; preset: AgentPreset; listed: ModelsRead | null; onChange: (model: string | null) => void }) {
  const g = useMessages(agentPresetsMessages).general;
  const { agent, model } = preset;
  const none = routedAgents().includes(agent) ? g.routerDecides : g.cliOwnModel(AGENTS[agent].label);
  if (agent === "claude") {
    const choices = !model || MODEL_CHOICES.some((m) => m.model === model) ? MODEL_CHOICES : [{ model, modelLabel: modelLabel(model) }, ...MODEL_CHOICES];
    return (
      <Choice
        id={id}
        describedBy={describedBy}
        value={model ?? NONE}
        options={[{ value: NONE, label: none }, ...choices.map((m) => ({ value: m.model, label: m.modelLabel }))]}
        onChange={(value) => onChange(value === NONE ? null : value)}
      />
    );
  }
  if (listed?.state === "loading") return <span id={id} className="text-xs text-dp-text-3">{g.modelsLoading}</span>;
  if (listed?.state === "ready") {
    const known = !model || listed.models.some((m) => m.id === model);
    const options = known ? listed.models : [{ id: model!, label: model! }, ...listed.models];
    return (
      <Choice
        id={id}
        describedBy={describedBy}
        value={model ?? NONE}
        options={[{ value: NONE, label: none }, ...options.map((m) => ({ value: m.id, label: m.label }))]}
        onChange={(value) => onChange(value === NONE ? null : value)}
      />
    );
  }
  return <ModelName id={id} describedBy={describedBy} value={model} placeholder={none} onChange={onChange} />;
}

/** A model typed, saved when the field is left: a name its CLI takes, or the field says so and keeps the old one. */
function ModelName({ id, describedBy, value, placeholder, onChange }: { id: string; describedBy?: string; value: string | null; placeholder: string; onChange: (model: string | null) => void }) {
  const g = useMessages(agentPresetsMessages).general;
  const [invalid, setInvalid] = useState(false);
  return (
    <Input
      id={id}
      // The stored name again after a save elsewhere (an undo, another agent chosen).
      key={`model:${value ?? ""}`}
      defaultValue={value ?? ""}
      placeholder={placeholder}
      aria-label={g.modelName}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      title={invalid ? g.modelInvalid : undefined}
      spellCheck={false}
      onChange={() => setInvalid(false)}
      onBlur={(e) => {
        const next = e.currentTarget.value.trim();
        if (next === (value ?? "")) return;
        if (next && !MODEL_ID.test(next)) {
          setInvalid(true);
          return;
        }
        onChange(next || null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") e.currentTarget.value = value ?? "";
        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
      }}
      className={cn(CONTROL, "h-8")}
    />
  );
}

/** A choice among a few, in a Select of the controls' width (`className` sets another: Settings › Fleets' roster fills its cell). */
export function Choice(props: {
  id: string;
  describedBy?: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  className?: string;
}) {
  const { value, onChange } = props;
  return (
    <Select value={value} onValueChange={(next) => next !== value && onChange(next)}>
      <SelectTrigger id={props.id} size="sm" aria-describedby={props.describedBy} className={props.className ?? CONTROL}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {props.options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * One kind's items under the preset: the edit panel's list (`ExtensionListView`), here a fixed set. What this folder
 * has, each on when the preset names it; then each name it holds that the folder lacks, missing and still on (turning
 * it off drops the name); an installed item its launch would still go without (a project server not approved, a
 * plugin's setting) says why too.
 */
function PresetKindList(props: Parameters<typeof PresetEditor>[0] & { kind: ExtensionKind }) {
  const { kind, preset, projectId, lists } = props;
  const t = useMessages(agentPresetsMessages);
  const c = useMessages(canvasMessages);
  const s = c.selection;
  if (lists.state === "loading") return <Note>{c.loading}</Note>;
  if (lists.state === "error") return <InlineProblem place="row" title={s.listFailed} next={s.listNext} error={lists.message} action={{ label: s.retry, onClick: props.onRetryLists }} />;

  const { items, missingNames } = presetRows(kind, lists.data[kind] ?? [], preset);
  const unlisted = <Note>{s.notListed[kind]}</Note>;
  if (items.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <Note>{s.empty[kind](folderName(props.cwd))}</Note>
        {unlisted}
      </div>
    );
  }
  const words = {
    ownServer: s.ownServerAlwaysOn,
    followsPlugin: s.followsPlugin,
    pluginOff: s.offWithPlugin,
    missing: (m: PresetMissing | undefined) => missingText(m, t.missing),
  };
  const save = (shown: readonly (typeof items)[number][], on: boolean) => void savePreset(projectId, preset.id, (latest) => presetSwitch(latest, kind, shown, on));
  return (
    <ExtensionListView
      kind={kind}
      items={items}
      stateOf={(item) => {
        const reported = missingFor(props.missing, MISSING_KIND[kind], item.id);
        // A plugin this PC lacks offers Claude's own install, in a terminal in plain sight.
        const install =
          kind === "plugins" && canInstallPlugin(item.id)
            ? { text: t.missing.installPlugin, label: t.missing.installPluginLabel(item.id), onClick: () => void installPresetPlugin(item.id) }
            : undefined;
        if (missingNames.has(item.id)) return { on: true, locked: false, missing: words.missing(reported), action: install };
        const state = presetRowState(kind, item, preset, words);
        return reported && state.on && !state.locked ? { ...state, missing: words.missing(reported) } : state;
      }}
      onToggle={(item, on) => save([item], on)}
      onSwitchAll={save}
      after={unlisted}
    />
  );
}

/** The text added to the agent's system prompt: saved when the field is left, never at each key (each save may offer a restart). */
function Instructions({ projectId, preset }: { projectId: string; preset: AgentPreset }) {
  const t = useMessages(agentPresetsMessages).instructions;
  const id = useId();
  const hint = useId();
  const commit = (value: string) => {
    if (value !== preset.instructions) void savePreset(projectId, preset.id, { instructions: value });
  };
  return (
    <div className="flex max-w-2xl flex-col gap-2">
      <Label htmlFor={id}>{t.label}</Label>
      <p id={hint} className="text-(length:--text-ui) leading-5 text-dp-text-2">
        {t.hint}
      </p>
      <Textarea
        id={id}
        key={`instructions:${preset.id}:${preset.instructions}`}
        aria-describedby={hint}
        defaultValue={preset.instructions}
        placeholder={t.placeholder}
        spellCheck={false}
        onBlur={(e) => commit(e.currentTarget.value)}
        className="min-h-60 text-(length:--text-ui) md:text-(length:--text-ui)"
      />
    </div>
  );
}

function Label({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="dp-label">
      {children}
    </label>
  );
}
