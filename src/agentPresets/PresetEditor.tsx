import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronRight, CopyPlus, SlidersHorizontal, Trash2, TriangleAlert } from "lucide-react";
import { agentsStore, isAvailable, useAgents } from "@/agents/agentsStore";
import { can, routedAgents } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import { effortLevelsShown, ownAgentsOff } from "@/agents/modelEfforts";
import { useSubagentSettings } from "@/app/subagentSettings";
import { canvasMessages } from "@/canvas/messages";
import { useAgentModels, type ModelsRead } from "@/canvas/useAgentModels";
import type { ExtensionKind, ExtensionLists } from "@/canvas/ExtensionList";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import type { Permission } from "@/ipc/pty";
import { cn } from "@/lib/utils";
import { MODEL_CHOICES, MODEL_ID, modelLabel, type EffortLevel } from "@/mission/router";
import { permissionHelpFor } from "@/canvas/permissionHelp";
import { KIT_COLUMN, KIT_DETAIL, KIT_LINE_FIELD, KIT_NAME_FIELD, KIT_SCROLL, KitHead } from "@/libraryPage/kitParts";
import { DetailPart, PROSE, Rows, SETTING_HINT, ToggleRow } from "@/settings/parts";
import { GreyedHint } from "@/shell/GreyedHint";
import { IconButton } from "@/shell/buttons";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { launchPresetAt } from "./launchPreset";
import { Marks } from "./Marks";
import { agentPresetsMessages } from "./messages";
import { presetTakes } from "./parts";
import { PresetKit } from "./PresetKit";
import { PresetNotOn } from "./PresetNotOn";
import { presetRows } from "./presetLists";
import { presetErrorText, presetsChange, savePreset } from "./save";
import { clearSaved } from "./savedStore";
import { SavedFooter } from "./SavedFooter";
import { agentPresetsStore, type PresetError } from "./store";
import { MAX_DESCRIPTION, PRESET_AGENTS, presetPurpose, type AgentPreset, type PresetMissing } from "./types";

const ALL_KINDS: readonly ExtensionKind[] = ["skills", "plugins", "mcp", "agents"];

/** Radix's Select holds no empty value: the choice of none (the router, the agent's own level, its settings). */
const NONE = "none";
const PERMISSIONS: readonly Permission[] = ["ask", "edits", "work"];
/** A setting's control where it stands alone, as in the other sections. */
const CONTROL = "w-56";

/**
 * One preset, read and edited on one page (docs/design/agent-presets.md), each change saved as it is made: its head
 * (name, what it is for, its marks; Start an agent, Duplicate, Delete), its kit (what it loads, only
 * what is on, each kind's Edit opening its whole list in place), how it launches (model, effort, permissions) in one
 * row, its instructions, and, folded, the tool it runs on and what that cannot hold. It replaced six tabs, where what a preset gives an
 * agent took five clicks to read (the user, 2026-12-17: "still not very usable"). A running terminal never changes: its
 * next launch reads the preset, and the footer says so.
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
}) {
  const { preset } = props;
  return (
    // The next edit takes the footer's "Saved" away: its save says it again.
    <section aria-label={preset.name} data-preset-editor={preset.id} onInputCapture={() => clearSaved(preset.id)} className={KIT_DETAIL}>
      <div data-preset-scroll className={KIT_SCROLL}>
        <div className={KIT_COLUMN}>
          <Head {...props} />
          <PresetKit projectId={props.projectId} preset={preset} cwd={props.cwd} lists={props.lists} onRetryLists={props.onRetryLists} missing={props.missing} />
          <Launch {...props} />
          <UsedFor {...props} />
          {presetTakes(preset.agent, "instructions") && <Instructions projectId={props.projectId} preset={preset} />}
          <Advanced projectId={props.projectId} preset={preset} />
        </div>
      </div>
      <SavedFooter presetId={preset.id} />
    </section>
  );
}

/** Folded at the page's foot: the tool the preset runs on, and what of the preset that tool cannot hold. */
function Advanced({ projectId, preset }: { projectId: string; preset: AgentPreset }) {
  const g = useMessages(agentPresetsMessages).general;
  const [open, setOpen] = useState(false);
  const body = useId();
  const agentId = useId();
  const agentHint = useId();
  return (
    <div data-preset-advanced className="border-t border-dp-line pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setOpen((was) => !was)}
        className="flex w-full items-center gap-1 rounded-sm py-1 text-left text-(length:--text-ui) font-medium text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent focus-visible:outline-none"
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-2 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-90")} />
        {g.advanced}
      </button>
      <div id={body} hidden={!open} className="flex flex-col gap-2 pt-2">
        {/* Another tool clears the model and the effort, which are the old one's. */}
        <span data-preset-agent={preset.agent} className="flex items-center gap-2 pl-[18px]">
          <label htmlFor={agentId} className="text-xs text-dp-text-2">
            {g.agent}
          </label>
          <Choice
            id={agentId}
            describedBy={agentHint}
            value={preset.agent}
            options={PRESET_AGENTS.map((value) => ({ value, label: AGENTS[value].label }))}
            onChange={(value) => void savePreset(projectId, preset.id, { agent: value as AgentPreset["agent"], model: null, effort: null })}
            className="w-32"
          />
          <span id={agentHint} className="sr-only">
            {g.agentHint}
          </span>
        </span>
        <PresetNotOn agent={preset.agent} />
      </div>
    </div>
  );
}

/** How many of what a preset names its launch would go without: the launch's own count, else what the lists show missing. */
function countMissing(preset: AgentPreset, lists: ExtensionLists, missing: PresetMissing[] | null): number {
  if (missing) return missing.length;
  if (lists.state !== "ready") return 0;
  return ALL_KINDS.filter((kind) => presetTakes(preset.agent, kind)).reduce((sum, kind) => sum + presetRows(kind, lists.data[kind] ?? [], preset).missingNames.size, 0);
}

/**
 * The page's head: the name as its title field, what the preset is for under it, its marks and what it misses, and
 * its three actions. A preset is something to start agents from, so Start an agent stands first among them.
 */
function Head(props: Parameters<typeof PresetEditor>[0]) {
  const { projectId, preset } = props;
  const t = useMessages(agentPresetsMessages);
  const g = t.general;
  const nameHint = useId();
  const derivedHint = useId();
  const derived = preset.description ? "" : presetPurpose(preset);
  const [nameError, setNameError] = useState<string | null>(null);
  const missingCount = countMissing(preset, props.lists, props.missing);
  const commitName = async (input: HTMLInputElement) => {
    const name = input.value.trim();
    if (name === preset.name) {
      setNameError(null);
      return;
    }
    const refused: PresetError | null = await savePreset(projectId, preset.id, { name }, ["blankName", "nameTaken"]);
    setNameError(refused ? presetErrorText(refused) : null);
  };
  const commitDescription = (value: string) => {
    const next = value.replace(/\s+/g, " ").trim();
    if (next !== (preset.description ?? "")) void savePreset(projectId, preset.id, { description: next });
  };
  return (
    <KitHead
      icon={SlidersHorizontal}
      name={
        <div data-preset-name="" className="flex min-w-0 max-w-full flex-col">
          <Input
            // A rename elsewhere (a duplicate, an undo) puts the field back on the stored name.
            key={`name:${preset.id}:${preset.name}`}
            aria-label={g.name}
            aria-describedby={nameHint}
            aria-invalid={nameError !== null}
            defaultValue={preset.name}
            autoFocus={props.fresh}
            onFocus={(e) => props.fresh && e.currentTarget.select()}
            onBlur={(e) => {
              // The keyboard was given once: a rename that remounts the field leaves it where it is.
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
            spellCheck={false}
            // The page's title, written in place: a step over the fields, the field's frame quiet until pointed at.
            className={KIT_NAME_FIELD}
          />
          {nameError ? (
            <p id={nameHint} role="alert" className="text-(length:--text-ui) leading-5 text-dp-danger">
              {nameError}
            </p>
          ) : (
            <span id={nameHint} className="sr-only">
              {g.nameHint}
            </span>
          )}
        </div>
      }
      tags={
        <>
          <Marks isDefault={props.isDefault} isSubagentDefault={props.isSubagentDefault} />
          {missingCount > 0 && (
            <span data-missing-count className="flex shrink-0 items-center gap-1 text-xs text-dp-text-2">
              <TriangleAlert aria-hidden className="size-3.5 text-dp-wait" />
              {t.missing.count(missingCount)}
            </span>
          )}
        </>
      }
      actions={
        <>
          <IconButton label={t.duplicate} onClick={props.onDuplicate}>
            <CopyPlus />
          </IconButton>
          <IconButton label={t.delete} onClick={props.onDelete} className="hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
            <Trash2 />
          </IconButton>
          <StartButton preset={preset} />
        </>
      }
      line={
        // With none of its own, the field shows the line the lists show for it, and says where it comes from.
        <div data-preset-description="" className="flex flex-col">
          <Input
            key={`description:${preset.id}:${preset.description ?? ""}`}
            aria-label={t.head.description}
            aria-describedby={derived ? derivedHint : undefined}
            defaultValue={preset.description ?? ""}
            placeholder={derived || t.head.descriptionPlaceholder}
            maxLength={MAX_DESCRIPTION}
            onBlur={(e) => commitDescription(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") e.currentTarget.value = preset.description ?? "";
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
            className={KIT_LINE_FIELD}
          />
          {derived && (
            <p id={derivedHint} data-description-derived="" className="text-xs text-dp-text-3">
              {t.head.descriptionDerived}
            </p>
          )}
        </div>
      }
    />
  );
}

/** The repo's two defaults, each a switch on the preset it holds: on here, it leaves the one that had it. Only Claude's go to sub-agents. */
function UsedFor({ projectId, preset, isDefault, isSubagentDefault }: Parameters<typeof PresetEditor>[0]) {
  const t = useMessages(agentPresetsMessages);
  const set = (which: "setDefault" | "setSubagentDefault", on: boolean) => void presetsChange(() => agentPresetsStore.getState()[which](projectId, on ? preset.id : null));
  return (
    <DetailPart heading="h4" data-preset-used-for="" label={t.usedFor.title}>
      <Rows className="-mt-3 border-y-0">
        <ToggleRow data-default-switch="default" label={t.usedFor.default} hint={t.usedFor.defaultHint} checked={isDefault} onCheckedChange={(on) => set("setDefault", on)} />
        {(preset.agent === "claude" || isSubagentDefault) && (
          <ToggleRow data-default-switch="subagent" label={t.usedFor.subagents} hint={t.usedFor.subagentsHint} checked={isSubagentDefault} onCheckedChange={(on) => set("setSubagentDefault", on)} />
        )}
      </Rows>
    </DetailPart>
  );
}

/**
 * Start an agent from the preset, on the last canvas shown (brought back: Settings is a tab of its own), as the Presets
 * pop-up's rows do. Greyed, its hint says why: no canvas in the project, or its CLI not on this PC.
 */
function StartButton({ preset }: { preset: AgentPreset }) {
  const t = useMessages(agentPresetsMessages);
  const meta = AGENTS[preset.agent];
  // Before the agents are known nothing is greyed (they are looked for once, as the pop-up does).
  const installed = useAgents((s) => !s.loaded || isAvailable(s.agents, preset.agent));
  const hasCanvas = useWorkspaces((s) => s.workspaces.some(isCanvas));
  useEffect(() => {
    if (!agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
  }, []);
  const why = !hasCanvas ? t.panel.noCanvas : !installed ? t.panel.notInstalled(meta.label) : null;
  return (
    <GreyedHint label={why ?? t.panel.startOnLast} className="inline-block">
      <Button type="button" variant="outline" size="sm" data-start-preset="" aria-label={t.head.startLabel(preset.name)} disabled={why !== null} onClick={() => void launchPresetAt(preset.id)} className="disabled:text-dp-text-3 disabled:opacity-100">
        <meta.Icon aria-hidden data-icon="inline-start" tone={why ? "ink" : "auto"} className="size-3.5" />
        {t.head.start}
      </Button>
    </GreyedHint>
  );
}

/**
 * How a terminal of the preset launches, in one row of three fields, one under the other where the page is narrow: its
 * model, effort and permissions. A field shows where its CLI's capability cell is built (`parts.ts`); what it lacks is
 * folded at the page's foot. Nothing shows for a CLI that takes none of them.
 */
function Launch(props: Parameters<typeof PresetEditor>[0]) {
  const { projectId, preset } = props;
  const agent = preset.agent;
  const t = useMessages(agentPresetsMessages);
  const g = t.general;
  const sel = useMessages(canvasMessages).selection;
  const save = (patch: Parameters<typeof savePreset>[2]) => void savePreset(projectId, preset.id, patch);
  // A CLI that lists its models (Codex's catalog) names them here, and its effort levels follow the model chosen.
  const listsModels = agent !== "claude" && presetTakes(agent, "model") && can(agent, "modelList");
  const listed = useAgentModels(agent, props.cwd, listsModels && props.cwd !== "");
  const terminals = useSubagentSettings((state) => state.terminals);
  const levels = effortLevelsShown(listsModels ? listed : null, preset.model ?? undefined, !ownAgentsOff({ agent, role: undefined }, terminals));
  const withUltra = effortLevelsShown(listsModels ? listed : null, preset.model ?? undefined);
  if (!(["model", "effort", "permission"] as const).some((part) => presetTakes(agent, part))) return null;
  return (
    <DetailPart heading="h4" label={g.launch}>
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 @lg/detail:grid-cols-3">
        {presetTakes(agent, "model") && (
          <Field label={g.model} hint={preset.model ? undefined : routedAgents().includes(agent) ? g.modelHint : undefined}>
            {({ id, describedBy }) => <ModelControl id={id} describedBy={describedBy} preset={preset} listed={listsModels ? listed : null} onChange={(model) => save({ model })} wide />}
          </Field>
        )}
        {presetTakes(agent, "effort") && (levels.length > 0 || (listsModels && listed.state === "ready")) && (
          <Field label={g.effort} hint={levels.length > 0 && withUltra.includes("ultra") && !levels.includes("ultra") ? g.ultraOff : undefined}>
            {({ id, describedBy }) =>
              levels.length === 0 ? (
                <span id={id} data-effort-none className="flex h-7 items-center text-xs text-dp-text-3">
                  {preset.model ? g.effortNoLevels : g.effortNeedsModel}
                </span>
              ) : (
                <Choice
                  id={id}
                  describedBy={describedBy}
                  value={preset.effort && levels.includes(preset.effort) ? preset.effort : NONE}
                  options={[{ value: NONE, label: g.effortOwn }, ...levels.map((level) => ({ value: level, label: sel.efforts[level] }))]}
                  onChange={(value) => save({ effort: value === NONE ? null : (value as EffortLevel) })}
                  className="w-full"
                />
              )
            }
          </Field>
        )}
        {presetTakes(agent, "permission") && (
          <Field label={g.permission} hint={preset.permission ? [permissionHelpFor(sel, agent)[preset.permission], ...(preset.permission === "work" ? [g.permissionChat] : [])].join(". ") : undefined}>
            {({ id, describedBy }) => (
              <Choice
                id={id}
                describedBy={describedBy}
                value={preset.permission ?? NONE}
                options={[{ value: NONE, label: g.permissionOwn }, ...PERMISSIONS.map((p) => ({ value: p, label: sel.permissions[p] }))]}
                onChange={(value) => save({ permission: value === NONE ? null : (value as Permission) })}
                className="w-full"
              />
            )}
          </Field>
        )}
      </div>
    </DetailPart>
  );
}

/** A field of the launch row: its name over its control, what it does under it. */
function Field({
  label,
  hint,
  children,
  ...data
}: {
  label: string;
  hint?: string;
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
  const id = useId();
  const hintId = useId();
  return (
    <div {...data} className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs leading-4 text-dp-text-2">
        {label}
      </label>
      {children({ id, describedBy: hint ? hintId : undefined })}
      {hint && (
        <p id={hintId} className="text-xs leading-4 text-pretty text-dp-text-3">
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * The model of a preset: its CLI's own choices; a CLI that lists its models (Codex), its list; any other, a name typed,
 * checked as a launch checks it. "None" is the router's choice where the CLI is routed, else the CLI's own. `wide`: as
 * wide as its field.
 */
function ModelControl({ id, describedBy, preset, listed, onChange, wide = false }: { id: string; describedBy?: string; preset: AgentPreset; listed: ModelsRead | null; onChange: (model: string | null) => void; wide?: boolean }) {
  const g = useMessages(agentPresetsMessages).general;
  const { agent, model } = preset;
  const none = routedAgents().includes(agent) ? g.routerDecides : g.cliOwnModel(AGENTS[agent].label);
  const width = wide ? "w-full" : CONTROL;
  if (agent === "claude") {
    const choices = !model || MODEL_CHOICES.some((m) => m.model === model) ? MODEL_CHOICES : [{ model, modelLabel: modelLabel(model) }, ...MODEL_CHOICES];
    return (
      <Choice
        id={id}
        describedBy={describedBy}
        value={model ?? NONE}
        options={[{ value: NONE, label: none }, ...choices.map((m) => ({ value: m.model, label: m.modelLabel }))]}
        onChange={(value) => onChange(value === NONE ? null : value)}
        className={width}
      />
    );
  }
  if (listed?.state === "loading") return <span id={id} className="flex h-7 items-center text-xs text-dp-text-3">{g.modelsLoading}</span>;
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
        className={width}
      />
    );
  }
  return <ModelName id={id} describedBy={describedBy} value={model} placeholder={none} onChange={onChange} className={width} />;
}

/** A model typed, saved when the field is left: a name its CLI takes, or the field says so and keeps the old one. */
function ModelName({ id, describedBy, value, placeholder, onChange, className }: { id: string; describedBy?: string; value: string | null; placeholder: string; onChange: (model: string | null) => void; className: string }) {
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
      className={cn(className, "h-7")}
    />
  );
}

/** A choice among a few, in a Select of the controls' width (`className` sets another: Library › Fleet types' roster fills its cell). */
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
 * The text added to the agent's system prompt: saved when the field is left, never at each key (each save may offer a
 * restart). The field grows with its text up to most of the window, then scrolls; its size is said under it.
 */
function Instructions({ projectId, preset }: { projectId: string; preset: AgentPreset }) {
  const t = useMessages(agentPresetsMessages).instructions;
  const id = useId();
  const hint = useId();
  const [text, setText] = useState(preset.instructions);
  useEffect(() => setText(preset.instructions), [preset.instructions]);
  const commit = (value: string) => {
    if (value !== preset.instructions) void savePreset(projectId, preset.id, { instructions: value });
  };
  const lines = text ? text.split(/\r?\n/).length : 0;
  return (
    <DetailPart label={t.label} htmlFor={id} hint={<p id={hint} className={cn(PROSE, SETTING_HINT, "text-dp-text-3")}>{t.hint}</p>}>
      <Textarea
        id={id}
        data-preset-instructions=""
        key={`instructions:${preset.id}:${preset.instructions}`}
        aria-describedby={hint}
        defaultValue={preset.instructions}
        placeholder={t.placeholder}
        spellCheck={false}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={(e) => commit(e.currentTarget.value)}
        className="field-sizing-content min-h-48 max-h-[70vh] text-(length:--text-ui) leading-6 md:text-(length:--text-ui)"
      />
      {text && <p className="text-xs text-dp-text-3 tabular-nums">{t.size(lines, text.length)}</p>}
    </DetailPart>
  );
}
