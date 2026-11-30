import { useId, useState, type ReactNode } from "react";
import { Copy, Trash2, TriangleAlert } from "lucide-react";
import { canvasMessages } from "@/canvas/messages";
import { ExtensionListView, folderName, Note, type ExtensionKind, type ExtensionLists } from "@/canvas/ExtensionList";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import type { Permission } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { EFFORT_LEVELS, MODEL_CHOICES, modelLabel, type EffortLevel } from "@/mission/router";
import { SettingRow, SettingsGroup, ToggleRow } from "@/settings/parts";
import { IconButton } from "@/shell/buttons";
import { CarriedServers } from "./CarriedServers";
import { canInstallPlugin, installPresetPlugin } from "./installPlugin";
import { Marks } from "./Marks";
import { agentPresetsMessages } from "./messages";
import { MISSING_KIND, missingFor, missingText, presetRows, presetRowState, presetSwitch } from "./presetLists";
import { presetErrorText, savePreset } from "./save";
import type { PresetError } from "./store";
import type { AgentPreset, PresetMissing } from "./types";

export type PresetTab = "general" | ExtensionKind | "instructions";
const KINDS: readonly ExtensionKind[] = ["skills", "plugins", "mcp", "agents"];
const TABS: readonly PresetTab[] = ["general", ...KINDS, "instructions"];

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
  const [tab, setTab] = useState<PresetTab>("general");
  const missingCount = countMissing(preset, props.lists, props.missing);
  return (
    <section aria-label={preset.name} data-preset-editor={preset.id} className="@container/editor flex min-h-0 min-w-0 flex-1 flex-col">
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
          {TABS.map((value) => (
            <PanelTabsTrigger key={value} value={value} data-preset-tab={value}>
              {t.tabs[value]}
            </PanelTabsTrigger>
          ))}
        </PanelTabsList>
        <PanelTabsContent value="general" className={PAGE}>
          <General {...props} />
        </PanelTabsContent>
        {KINDS.map((kind) => (
          <PanelTabsContent key={kind} value={kind} className={PAGE}>
            <div className="flex max-w-2xl flex-col gap-4">
              <PresetKindList kind={kind} {...props} />
              {kind === "mcp" && <CarriedServers projectId={props.projectId} preset={preset} missing={props.missing} />}
            </div>
          </PanelTabsContent>
        ))}
        <PanelTabsContent value="instructions" className={PAGE}>
          <Instructions projectId={props.projectId} preset={preset} />
        </PanelTabsContent>
      </PanelTabs>
      <p className="shrink-0 border-t border-dp-line px-6 py-2 text-xs text-pretty text-dp-text-2">{t.appliesNext}</p>
    </section>
  );
}

/** A tab's page: it scrolls as a whole, its fields keeping the room of their focus rings. */
const PAGE = "min-h-0 flex-1 overflow-y-auto px-6 pt-4 pb-6";

/** How many of what a preset names its launch would go without: the launch's own count, else what the lists show missing. */
function countMissing(preset: AgentPreset, lists: ExtensionLists, missing: PresetMissing[] | null): number {
  if (missing) return missing.length;
  if (lists.state !== "ready") return 0;
  return KINDS.reduce((sum, kind) => sum + presetRows(kind, lists.data[kind] ?? [], preset).missingNames.size, 0);
}

function General(props: Parameters<typeof PresetEditor>[0]) {
  const { projectId, preset } = props;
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
  const models = !preset.model || MODEL_CHOICES.some((m) => m.model === preset.model) ? MODEL_CHOICES : [{ model: preset.model, modelLabel: modelLabel(preset.model) }, ...MODEL_CHOICES];
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <SettingsGroup label={g.identity}>
        <SettingRow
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
              className={cn(CONTROL, "h-8")}
            />
          )}
        />
        <SettingRow
          label={g.agent}
          control={({ id, describedBy }) => (
            <Select value="claude" onValueChange={() => undefined}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className={CONTROL}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="claude">{g.claude}</SelectItem>
                {/* Shown, never picked: greyed by its ink, its reason beside it (docs/design-system.md, Disabled). */}
                <SelectItem value="codex" disabled className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
                  {g.codex} · {g.codexLater}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        />
      </SettingsGroup>
      <SettingsGroup label={g.launch}>
        <SettingRow
          label={g.model}
          hint={preset.model ? undefined : g.modelHint}
          control={({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              value={preset.model ?? NONE}
              options={[{ value: NONE, label: g.routerDecides }, ...models.map((m) => ({ value: m.model, label: m.modelLabel }))]}
              onChange={(value) => save({ model: value === NONE ? null : value })}
            />
          )}
        />
        <SettingRow
          label={g.effort}
          control={({ id, describedBy }) => (
            <Choice
              id={id}
              describedBy={describedBy}
              value={preset.effort ?? NONE}
              options={[{ value: NONE, label: g.effortOwn }, ...EFFORT_LEVELS.map((level) => ({ value: level, label: sel.efforts[level] }))]}
              onChange={(value) => save({ effort: value === NONE ? null : (value as EffortLevel) })}
            />
          )}
        />
        <SettingRow
          label={g.permission}
          hint={preset.permission ? sel.permissionHelp[preset.permission] : undefined}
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
      </SettingsGroup>
      <SettingsGroup label={g.marks}>
        <ToggleRow label={g.isDefault} hint={t.defaultMarkHint} checked={props.isDefault} onCheckedChange={(on) => props.onMark("default", on)} data-preset-mark="default" />
        <ToggleRow
          label={g.isSubagentDefault}
          hint={t.subagentMarkHint}
          checked={props.isSubagentDefault}
          onCheckedChange={(on) => props.onMark("subagent", on)}
          data-preset-mark="subagent"
        />
      </SettingsGroup>
    </div>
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
      <p id={hint} className="text-xs text-dp-text-2">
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
