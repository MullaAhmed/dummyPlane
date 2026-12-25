import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "zustand";
import { ListChecks, ListX, RotateCw, Search } from "lucide-react";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { loadAccounts, useAccounts } from "@/accounts/store";
import { useMessages } from "@/i18n";
import {
  baseOn,
  canSwitch,
  claudeExtensions,
  isOn,
  pickedOf,
  withItem,
  type ClaudeExtensions,
  type ExtensionChoice,
  type ExtensionItem,
} from "@/ipc/claudeExtensions";
import type { SubagentExtras } from "@/ipc/subagentExtras";
import { cn } from "@/lib/utils";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { sameFolder } from "@/nodes/terminal/folder";
import { Hint } from "@/shell/buttons";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf, updateSession, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { useNodeFolder } from "@/usage/usageStore";
import { ChatChoicesLine } from "./ChatChoicesLine";
import { canvasMessages } from "./messages";
import { keepCanvasFocus } from "./PanelAction";
import { launchEdited, restartNow, useRestartLine } from "./launchRestart";
import { PANEL_SWITCH } from "./SwitchRow";
import { noteChoiceChange, useRestartPending } from "./startedChoice";

/*
 * The skills, plugins, MCP servers and subagents a Claude terminal can turn
 * off or on, from its folder (the one its Claude runs in, while it runs:
 * useClaudeFolder), its profile, its claude.ai account and its
 * plugins. A plugin's skills, MCP servers and subagents are listed (source
 * "plugin") and are on only while their plugin is; its skills are fixed to its
 * switch in Plugins (`skillOverrides` doesn't reach them). dummyPlane's own MCP
 * server is listed, fixed. What nothing on disk names is said under its list,
 * not hidden: claude.ai's connectors, Claude Code's built-in plugins, bundled
 * skills and built-in subagents.
 */

export type ExtensionKind = keyof ClaudeExtensions;

export type ExtensionLists = { state: "loading" } | { state: "ready"; data: ClaudeExtensions } | { state: "error"; message: string };

/** From this many items on, a list gets a search field. */
const SEARCH_FROM = 9;

/**
 * What a Claude terminal in `cwd`, with its profile, can find, read once a
 * list is `wanted` and again when the folder or the profile changes. One call
 * returns the four lists. A terminal bound to a profile waits for the profiles:
 * the default one's lists would be another setup's.
 */
export function useClaudeExtensions(cwd: string, accountId: string | undefined, wanted: boolean): { lists: ExtensionLists; retry: () => void } {
  const accountsLoaded = useAccounts((s) => s.loaded);
  const configDir = useAccounts((s) => (accountId ? s.profiles.find((p) => p.id === accountId)?.configDir : undefined));
  const ready = !accountId || accountsLoaded;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<(ExtensionLists & { token: string }) | null>(null);
  const token = `${cwd}\n${configDir ?? ""}\n${attempt}`;
  const due = wanted && ready && result?.token !== token;

  useEffect(() => {
    if (wanted && !ready) void loadAccounts();
  }, [wanted, ready]);

  useEffect(() => {
    if (!due) return;
    setResult({ token, state: "loading" });
    // An answer for another folder or profile, or an older attempt, is dropped.
    const settle = (next: ExtensionLists) => setResult((previous) => (previous?.token === token ? { ...next, token } : previous));
    claudeExtensions(cwd, configDir).then(
      (data) => settle({ state: "ready", data }),
      (error: unknown) => settle({ state: "error", message: error instanceof Error ? error.message : String(error) }),
    );
  }, [due, token, cwd, configDir]);

  return { lists: result?.token === token ? result : { state: "loading" }, retry: () => setAttempt((n) => n + 1) };
}

/**
 * The folder a Claude terminal's lists are read from (`folder`), and the folder its Claude runs in when that is
 * another one than the saved folder (`live`). While a run of Claude is live, the folder its status line says it
 * was launched in: a user who `cd`s in the shell and starts `claude` by hand gets that folder's lists. A run is
 * live while the terminal runs and Claude hasn't left its shell (`left`, its session ended); what an earlier
 * launch reported doesn't count (useNodeFolder). Otherwise, and until the run's first status line, the saved
 * folder, kept too when Claude names it spelled otherwise (backslashes, case): the lists aren't read again.
 */
export function useClaudeFolder(nodeId: string, saved: string): { folder: string; live: string | null } {
  const running = useStore(terminalStatusStore, (s) => s.statuses[nodeId]?.state === "running");
  const left = useStore(agentActivityStore, (s) => s.activities[nodeId]?.left === true);
  const reported = useNodeFolder(nodeId);
  const live = running && !left && reported && !sameFolder(reported, saved) ? reported : null;
  return { folder: live ?? saved, live };
}

/** Over a list, the wheel scrolls it. Ctrl or Cmd held still zooms the canvas. A ref callback: it returns its cleanup. */
function keepListWheel(node: HTMLElement | null): (() => void) | undefined {
  if (!node) return undefined;
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
  };
  node.addEventListener("wheel", onWheel);
  return () => node.removeEventListener("wheel", onWheel);
}

export const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;

/**
 * What a list's baseline is, under the terminal's own switches: a sub-agent's spawner's pick, or the agent preset the
 * terminal started from (`@/agentPresets`). A preset is a fixed set: its subagents too, which no pick names.
 */
export interface ExtensionBaseline {
  extras: SubagentExtras;
  /** The preset's subagents: an installed subagent is on under it only when named here. Undefined: not a preset. */
  subagents?: readonly string[];
}

/**
 * One kind's list in the edit panel of a Claude terminal, or of a Fleet (its
 * session's, nested in the node): its items, each on or off for it alone, or
 * fixed and saying why. dummyPlane's own MCP server is one row (`withoutOwnServer`).
 * `cwd` is the folder the lists come from; `saved`, the terminal's own when that is another one (useClaudeFolder).
 */
export function ExtensionList(props: {
  nodeId: string;
  kind: ExtensionKind;
  cwd: string;
  saved: string | null;
  choice: ExtensionChoice | undefined;
  /**
   * What is on before the switches: a sub-agent's spawner's pick (`@/ipc/subagentExtras`), or the preset the
   * terminal started from (`presetBaseline`). The switches act on top of it.
   */
  baseline?: ExtensionBaseline;
  lists: ExtensionLists;
  onRetry: () => void;
}) {
  const { nodeId, kind, lists, baseline } = props;
  const extras = baseline?.extras;
  const t = useMessages(canvasMessages);
  const s = t.selection;
  const fleet = useNodes((state) => state.nodes[nodeId]?.kind === "fleet");

  if (lists.state === "loading") return <Note>{t.loading}</Note>;
  if (lists.state === "error") {
    // The retry takes no focus off the canvas, like every button of this panel.
    return <InlineProblem place="row" title={s.listFailed} next={s.listNext} error={lists.message} action={{ label: s.retry, onClick: props.onRetry, onMouseDown: keepCanvasFocus }} />;
  }

  const items = lists.data[kind] ?? [];
  // What Claude loads but nothing on disk names (claude.ai's connectors, Claude Code's own plugins, skills and
  // subagents): each tab says so under its list rather than leave it out unsaid.
  const unlisted = <Note>{s.notListed[kind]}</Note>;
  if (items.length === 0) {
    return (
      <>
        <Note>{s.empty[kind](folderName(props.cwd))}</Note>
        {unlisted}
      </>
    );
  }

  // A preset's subagents are a fixed set as well: no pick kind carries them, so they are read here (`agentsOff` still
  // turns off, on top of it). A plugin's subagent follows its plugin in the preset.
  const presetAgents = kind === "agents" ? baseline?.subagents : undefined;
  const base = (item: ExtensionItem): boolean => {
    if (!presetAgents || item.fixed === "own") return baseOn(kind, item, extras);
    if (item.source === "plugin") return item.plugin && extras?.plugins ? extras.plugins.includes(item.plugin) : item.enabled;
    return presetAgents.includes(item.id);
  };
  const onFor = (item: ExtensionItem, choice: ExtensionChoice | undefined) =>
    presetAgents ? !item.fixed && base(item) && !choice?.agentsOff?.includes(item.id) : isOn(kind, item, choice, extras);
  const switchable = (item: ExtensionItem) => (presetAgents ? !item.fixed && base(item) : canSwitch(kind, item, extras));

  // The latest stored choice, not the one of this render: two quick clicks both count.
  // Read and written where the session lives: a terminal's payload, a Fleet's `session`.
  const latest = () => sessionOf(nodesStore.getState().nodes[nodeId])?.extensions;
  const store = (before: ExtensionChoice | undefined, next: ExtensionChoice | undefined) => {
    noteChoiceChange(nodeId, before);
    updateSession(nodeId, { extensions: next });
    // A running terminal restarts on it when the panel folds (`launchRestart`): one restart for a list read through.
    launchEdited(nodeId, "list");
  };
  const toggle = (item: ExtensionItem, on: boolean) => {
    const before = latest();
    store(before, withItem(kind, item, on, before, extras));
  };
  // Select all, Unselect all: every item shown (the search applies) that a choice can switch, in one change.
  const switchAll = (shown: readonly ExtensionItem[], on: boolean) => {
    const before = latest();
    const changing = shown.filter((item) => switchable(item) && onFor(item, before) !== on);
    if (changing.length > 0) store(before, changing.reduce((next, item) => withItem(kind, item, on, next, extras), before));
  };
  // A kind its spawner picked, or its preset sets: an item left out (not one that follows its plugin) is off for that reason.
  const picked = presetAgents !== undefined || pickedOf(kind, extras) !== undefined;
  const fromPreset = baseline?.subagents !== undefined;
  const leftOut = (item: ExtensionItem) => picked && !item.fixed && item.source !== "plugin" && !base(item);
  const whyOff = (item: ExtensionItem) =>
    item.fixed === "own"
      ? fleet
        ? s.missionServerAlwaysOn
        : s.ownServerAlwaysOn
      : item.fixed === "plugin"
        ? s.followsPlugin
        : item.source === "plugin"
          ? s.offWithPlugin
          : leftOut(item)
            ? fromPreset
              ? s.leftOutByPreset
              : s.leftOutByPick
            : s.offInSettings;

  return (
    <ExtensionListView
      look="panel"
      kind={kind}
      items={items}
      // Plugins turn on as well as off; the others only turn off what the user's settings (or the pick, or the preset) leave on.
      // A row the pick or the preset leaves out is said once, by the list's note over it (`byNote`), not on each row.
      stateOf={(item) => ({ on: onFor(item, props.choice), locked: !switchable(item), why: whyOff(item), byNote: leftOut(item) })}
      onToggle={toggle}
      onSwitchAll={switchAll}
      onPress={keepCanvasFocus}
      note={picked && <Note>{fromPreset ? s.presetKind : s.pickedKind}</Note>}
      after={
        <>
          {unlisted}
          <RestartLine nodeId={nodeId} choice={props.choice} saved={props.saved} />
        </>
      }
    />
  );
}

/** How one row of a list stands: on or off, switchable or not and why not, or named and missing (`missing` says why). */
export interface ExtensionRowState {
  on: boolean;
  locked: boolean;
  /** Under a locked row's name: why it can't be switched. */
  why?: string;
  /**
   * The list's note over it already says `why` (a row its spawner's pick or its preset leaves out): in the panel's look
   * the row is dimmed and shows its description, and `why` is read to a screen reader only.
   */
  byNote?: boolean;
  /** A name the list holds that this folder lacks: why it is missing, shown in the row's second line. */
  missing?: string;
  /** What the source's word says, where the list is not Claude's (the stock hints name Claude's folder). */
  sourceHint?: string;
  /** What the row offers beside its box: a missing plugin's install. `label` names it whole, for the hint and a screen reader. */
  action?: { text: string; label: string; onClick: () => void };
}

/**
 * The rows of one kind with their search and Select all, whoever keeps the choice: a terminal's edit panel
 * (`ExtensionList`, on top of the user's setup) or an agent preset (`@/agentPresets`, a fixed set). The caller says how
 * each row stands and stores the switches; `onPress` runs on every press (the edit panel keeps the canvas's focus).
 */
export function ExtensionListView(props: {
  /**
   * The edit panel's look: a switch per row, the name at the UI step and medium, its description muted, its source a
   * quiet word at the row's end, a toolbar of words. Without it, the look Settings' preset editor keeps (a checkbox per row).
   */
  look?: "panel";
  kind: ExtensionKind;
  items: readonly ExtensionItem[];
  stateOf: (item: ExtensionItem) => ExtensionRowState;
  onToggle: (item: ExtensionItem, on: boolean) => void;
  /** Select all, Unselect all: the items shown (the search applies). */
  onSwitchAll: (shown: readonly ExtensionItem[], on: boolean) => void;
  onPress?: (event: React.MouseEvent) => void;
  /** Over the list: what its baseline is. */
  note?: React.ReactNode;
  /** Under the list. */
  after?: React.ReactNode;
}) {
  const { kind, items, stateOf, onPress } = props;
  const s = useMessages(canvasMessages).selection;
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = needle ? items.filter((item) => [item.name, item.id, item.description ?? ""].some((text) => text.toLowerCase().includes(needle))) : items;
  const states = new Map(shown.map((item) => [item.id, stateOf(item)]));
  const stateAt = (item: ExtensionItem) => states.get(item.id) ?? stateOf(item);
  const switchable = shown.filter((item) => !stateAt(item).locked);
  const onCount = shown.filter((item) => stateAt(item).on).length;
  const searchable = items.length >= SEARCH_FROM;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {props.note}
      {searchable && <SearchField label={s.search(s.kinds[kind])} value={query} onChange={setQuery} panel={props.look === "panel"} />}
      {shown.length > 0 && (
        <ListToolbar
          // While a search narrows the list, it counts the items shown: the ones its buttons switch.
          count={needle ? s.onCountShown(onCount, shown.length) : s.onCount(onCount, items.length)}
          canSelect={switchable.some((item) => !stateAt(item).on)}
          canUnselect={switchable.some((item) => stateAt(item).on)}
          onSwitchAll={(on) => props.onSwitchAll(shown, on)}
          onPress={onPress}
          // Under a scrollbar's stable gutter, the checkboxes' column sits 8 px further in.
          gutter={searchable}
          words={props.look === "panel"}
        />
      )}
      {shown.length === 0 ? (
        <Note>{s.noMatch(query.trim())}</Note>
      ) : (
        // The rows' text starts on the panel's edge, under its title and tabs; their hover runs 8 px past it (-mx-2).
        // A long list keeps its scrollbar's room: narrowing the search doesn't shift the checkboxes.
        <ul ref={keepListWheel} aria-label={s.tabs[kind]} className={cn("-mx-2 min-h-0 flex-1 overflow-y-auto", searchable && "[scrollbar-gutter:stable]")}>
          {shown.map((item) => (
            <ExtensionRow key={item.id} item={item} state={stateAt(item)} panel={props.look === "panel"} onPress={onPress} onToggle={(on) => props.onToggle(item, on)} />
          ))}
        </ul>
      )}
      {props.after}
    </div>
  );
}

/** A quiet line of a list: loading, empty, what it can't show. */
export function Note({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="py-1 text-xs text-dp-text-3">
      {children}
    </p>
  );
}

/**
 * A list's search. Its keys are its own (useNativeKeyDown): Backspace must not
 * reach the canvas, where it deletes the selected terminal. Escape clears the
 * search, then leaves the field.
 */
function SearchField({ label, value, onChange, panel = false }: { label: string; value: string; onChange: (value: string) => void; panel?: boolean }) {
  const placeholder = useMessages(canvasMessages).selection.searchPlaceholder;
  const field = useRef<HTMLInputElement>(null);
  useNativeKeyDown(field, (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    if (field.current?.value) onChange("");
    else field.current?.blur();
  });
  return (
    <div className="relative shrink-0">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-dp-text-3" />
      <Input
        ref={field}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        spellCheck={false}
        // The panel's look: its fields' fill and hairline, the boundary under the pointer, its value at the UI step.
        className={panel ? "h-7 rounded-md border-dp-line bg-dp-field pl-7 hover:border-dp-line-strong hover:bg-dp-field" : "h-7 rounded-md pl-7 text-xs md:text-xs"}
      />
    </div>
  );
}

/** The toolbar's buttons: as quiet as the count beside them until pointed at (Button's own weight is 500). */
const QUIET_BUTTON = "font-normal text-dp-text-2 hover:text-dp-text";

/**
 * Over a list, secondary to it: how many of its items are on, in the muted
 * text, and two buttons that switch every item shown on or off. A button that
 * would change nothing is disabled. The count starts on the rows' names; the
 * last button's label ends on the checkboxes' column, its hover as wide as a
 * row's (-mr-2), or the gutter's 8 px further in.
 */
function ListToolbar(props: {
  count: string;
  canSelect: boolean;
  canUnselect: boolean;
  onSwitchAll: (on: boolean) => void;
  onPress?: (event: React.MouseEvent) => void;
  gutter: boolean;
  /** The panel's look: the two buttons are their words alone, as quiet as the count. */
  words?: boolean;
}) {
  const t = useMessages(canvasMessages).selection;
  return (
    // A press on a disabled button lands here: in the edit panel it must not take the keyboard off the canvas either.
    <div onMouseDown={props.onPress} className={cn("flex h-6 shrink-0 items-center justify-between gap-2", !props.gutter && "-mr-2")}>
      <p role="status" className="min-w-0 truncate text-xs text-dp-text-3 tabular-nums">
        {props.count}
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="ghost" size="xs" disabled={!props.canSelect} onMouseDown={props.onPress} onClick={() => props.onSwitchAll(true)} className={QUIET_BUTTON}>
          {!props.words && <ListChecks aria-hidden data-icon="inline-start" className="size-3.5" />}
          {t.selectAll}
        </Button>
        <Button type="button" variant="ghost" size="xs" disabled={!props.canUnselect} onMouseDown={props.onPress} onClick={() => props.onSwitchAll(false)} className={QUIET_BUTTON}>
          {!props.words && <ListX aria-hidden data-icon="inline-start" className="size-3.5" />}
          {t.unselectAll}
        </Button>
      </div>
    </div>
  );
}

/**
 * The on/off box of a row, quieter than shadcn's filled one, which would be
 * the loudest thing in the panel thirteen times over: an empty frame when off;
 * when on, a faint ink tint and the check in ink. Its frame brightens with the
 * row's hover (HOVERED_BOX), unless the row is locked.
 */
export const QUIET_BOX =
  "border-dp-text-3 bg-transparent transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) after:-inset-1 dark:bg-transparent data-checked:border-dp-text-3 data-checked:bg-dp-accent-soft data-checked:text-dp-text dark:data-checked:bg-dp-accent-soft";
export const HOVERED_BOX = "group-hover/row:border-dp-text-2 data-checked:group-hover/row:border-dp-text-2";

/**
 * A row's second line, cut to one line; its whole text was only in a native title, which the keyboard never shows.
 * With the keyboard on the row's checkbox, it unfolds to four lines at most: a long description stays bounded.
 */
const REVEAL = "group-has-[:focus-visible]/row:line-clamp-4 group-has-[:focus-visible]/row:whitespace-normal";

/**
 * One item: its name, where it is set up and a one-line description, whole on hover. The row is its control's label. An
 * item the user's own settings (or its plugin) turn off stays off here, and an item that is fixed (a plugin's skill,
 * dummyPlane's own server) stays as it is: each says why on its second line, where the description would be.
 * The panel's look (`panel`): the name at the UI step and medium, the description muted, the source a quiet word at the
 * row's end rather than a mono tag after the name, a switch rather than a box; a row its list's note speaks for
 * (`byNote`) is dimmed and keeps its description, its reason read to a screen reader only.
 */
function ExtensionRow(props: { item: ExtensionItem; state: ExtensionRowState; panel?: boolean; onPress?: (event: React.MouseEvent) => void; onToggle: (on: boolean) => void }) {
  const { item, onToggle, panel = false } = props;
  const { on, locked, missing } = props.state;
  const t = useMessages(canvasMessages).selection;
  const id = useId();
  const described = useId();
  const reason = useId();
  const quietReason = panel && locked && !missing && props.state.byNote === true;
  const sourceHint = props.state.sourceHint ?? t.sourceHints[item.source];
  // Fixed, it says what it follows; off, why (the caller's words): a plugin's server or subagent is off because its
  // plugin is, not because of a setting of its own.
  return (
    <li
      data-extension={item.id}
      data-missing={missing ? "" : undefined}
      className={cn(
        "group/row flex min-h-10 gap-3 rounded-md px-2",
        // The panel's switch centres on its row; the preset's box stands on the name's line, the text under it.
        panel ? "items-center py-0.5" : "items-start py-2",
        !locked && "hover:bg-dp-hover",
      )}
    >
      {/* The preset's look: the box first, beside the name it turns on, where a box far right of the text was hard to
          tie to its row (the presets audit of 2026-12-17). The panel keeps its switch at the row's end. */}
      {!panel && (
        <Checkbox
          id={id}
          aria-label={item.name}
          aria-describedby={locked || missing ? reason : item.description ? described : undefined}
          checked={on}
          disabled={locked}
          onCheckedChange={(checked) => onToggle(checked === true)}
          onMouseDown={props.onPress}
          className={cn(QUIET_BOX, !locked && HOVERED_BOX, "mt-0.5")}
        />
      )}
      <label htmlFor={id} onMouseDown={props.onPress} className={cn("min-w-0 flex-1", locked ? "cursor-not-allowed" : "cursor-pointer")}>
        <span className="flex items-baseline gap-2">
          <span className={cn("min-w-0 truncate text-(length:--text-ui) leading-5", panel && "font-medium", locked ? "text-dp-text-3" : "text-dp-text")}>{item.name}</span>
          {/* A name this folder lacks says so by its word, where the source would be: never by a colour alone. */}
          {missing ? (
            <span className={cn("shrink-0 text-xs text-dp-wait", panel ? "ml-auto" : "font-mono")}>{t.missingTag}</span>
          ) : (
            <span className={cn("shrink-0 text-xs text-dp-text-3", panel ? "ml-auto" : "font-mono")} title={sourceHint}>
              {t.sources[item.source]}
            </span>
          )}
        </span>
        {/* Why it is off or fixed, whole: its checkbox is disabled, so no focus could unfold it. A description is
            cut to one line, its whole text on hover; the keyboard on the row's checkbox unfolds it, up to four lines (REVEAL).
            A missing one says why, whole: what to install. */}
        {missing ? (
          <span id={reason} className="block text-(length:--text-ui) text-dp-text-2">
            {missing}
          </span>
        ) : quietReason ? (
          <>
            {item.description && (
              <span aria-hidden className="block truncate text-xs text-dp-text-3" title={item.description}>
                {item.description}
              </span>
            )}
            <span id={reason} className="sr-only">
              {props.state.why}
            </span>
          </>
        ) : locked ? (
          <span id={reason} className="block text-xs text-dp-text-3">
            {props.state.why}
          </span>
        ) : (
          item.description && (
            <span id={described} className={cn("block truncate text-xs", panel ? "text-dp-text-3" : "text-dp-text-2", REVEAL)} title={item.description}>
              {item.description}
            </span>
          )
        )}
      </label>
      {props.state.action && (
        <Hint label={props.state.action.label}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={props.state.action.label}
            onMouseDown={props.onPress}
            onClick={props.state.action.onClick}
            className="shrink-0 text-xs font-normal text-dp-text-2 hover:text-dp-text"
          >
            {props.state.action.text}
          </Button>
        </Hint>
      )}
      {panel ? (
        <Switch
          id={id}
          aria-label={item.name}
          aria-describedby={locked || missing ? reason : item.description ? described : undefined}
          checked={on}
          disabled={locked}
          onCheckedChange={onToggle}
          onMouseDown={props.onPress}
          className={PANEL_SWITCH}
        />
      ) : null}
    </li>
  );
}

/**
 * Under a list: when a change applies, and, for a running terminal whose session started with another choice,
 * restarting it now. While the lists are another folder's than the saved one (`saved`, a `claude` started by hand
 * elsewhere), it says, once and before any restart is offered, that a change is kept by name for the next launch in
 * the saved folder; the restart is named after that folder, where it starts.
 */
function RestartLine(props: { nodeId: string; choice: ExtensionChoice | undefined; saved: string | null }) {
  const chat = useNodes((state) => sessionOf(state.nodes[props.nodeId])?.engine !== undefined);
  return chat ? <ChatChoicesLine nodeId={props.nodeId} choice={props.choice} /> : <TerminalRestartLine {...props} />;
}

function TerminalRestartLine({ nodeId, choice, saved }: { nodeId: string; choice: ExtensionChoice | undefined; saved: string | null }) {
  const t = useMessages(canvasMessages).selection;
  const pending = useRestartPending(nodeId, choice);
  const fleet = useNodes((state) => state.nodes[nodeId]?.kind === "fleet");
  const restart = () => restartNow(nodeId);
  // While its change restarts it by itself, the line says when.
  const line = useRestartLine(nodeId, t.runningOldChoice);
  const offer = pending && (
    <Button type="button" variant="secondary" size="sm" onMouseDown={keepCanvasFocus} onClick={restart} className="text-xs font-normal text-dp-text-2 hover:text-dp-text">
      <RotateCw className="size-3.5" />
      {saved ? t.restartIn(folderName(saved)) : t.restartNow}
    </Button>
  );
  if (saved) {
    // The note wraps, whole: it is the one place a list says where its changes go.
    return (
      <div className="flex shrink-0 flex-col gap-1 border-t border-dp-line pt-2">
        <p data-live-choice title={saved} className="text-xs leading-4 text-dp-text-3">
          {t.liveChoice(folderName(saved))}
        </p>
        {pending && (
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 py-1.5 text-xs leading-4 break-words text-dp-text">{line}</p>
            {offer}
          </div>
        )}
      </div>
    );
  }
  // As tall as the button on one line (py-1.5 and leading-4 make 28 px), and it wraps rather than cut what the restart does.
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-t border-dp-line pt-2">
      <p className={cn("min-w-0 py-1.5 text-xs leading-4 break-words", pending ? "text-dp-text" : "text-dp-text-2")}>{pending ? line : fleet ? t.appliesOnRestartFleet : t.appliesOnRestart}</p>
      {offer}
    </div>
  );
}
