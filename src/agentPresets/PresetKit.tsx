import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { TriangleAlert } from "lucide-react";
import { canvasMessages } from "@/canvas/messages";
import { ExtensionListView, folderName, Note, type ExtensionKind, type ExtensionLists } from "@/canvas/ExtensionList";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import { cn } from "@/lib/utils";
import { GROUP_HEADING, SETTING_HINT } from "@/settings/parts";
import { openSettings } from "@/settings/settingsStore";
import { Hint } from "@/shell/buttons";
import { CarriedServers } from "./CarriedServers";
import { canInstallPlugin, installPresetPlugin } from "./installPlugin";
import { agentPresetsMessages } from "./messages";
import { presetTakes } from "./parts";
import { MISSING_KIND, missingFor, missingText, presetNames, presetRows, presetRowState, presetSwitch, withPlugins } from "./presetLists";
import { savePreset } from "./save";
import type { AgentPreset, PresetMissing } from "./types";

/**
 * A preset's kit (docs/design/agent-presets.md): what a terminal started from it loads, one block per kind it takes
 * (skills, plugins, MCP servers, subagents), each showing only what is ON, at a glance, as names. Its Edit opens the
 * kind's whole list in place, what is on first, to turn items on or off; Done folds it back. A name the folder lacks is
 * said under the names, with why and the install there is (a plugin's). The servers the preset carries itself stand in
 * the MCP servers' block. The names show at once, from the preset itself: the folder's lists only add what is missing.
 */
export function PresetKit(props: { projectId: string; preset: AgentPreset; cwd: string; lists: ExtensionLists; onRetryLists: () => void; missing: PresetMissing[] | null }) {
  const t = useMessages(agentPresetsMessages);
  const headingId = useId();
  const kinds = (["skills", "plugins", "mcp", "agents"] as const).filter((kind) => presetTakes(props.preset.agent, kind));
  if (kinds.length === 0) return null;
  return (
    <section aria-labelledby={headingId} data-preset-kit className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h4 id={headingId} className={GROUP_HEADING}>
          {t.kit.title}
        </h4>
        <p className={cn(SETTING_HINT, "text-dp-text-3")}>{t.kit.hint}</p>
      </div>
      <div className="flex flex-col divide-y divide-dp-line rounded-lg border border-dp-line">
        {kinds.map((kind) => (
          <KitKind key={kind} kind={kind} {...props} />
        ))}
      </div>
    </section>
  );
}

/** A name of the kit, as a chip: the tag's radius, a hairline, the code font (a name is an id, as a missing one is said). The template preview shows its kit the same way. */
export const KIT_CHIP = "flex h-6 max-w-full items-center rounded-sm border border-dp-line bg-dp-card px-2 font-mono text-xs text-dp-text";

/** A name as the kit shows it: a plugin's without its marketplace (`linear@…`), whole in the list its Edit opens. */
const shortName = (kind: ExtensionKind, name: string) => (kind === "plugins" ? name.split("@")[0] || name : name);

function KitKind(props: Parameters<typeof PresetKit>[0] & { kind: ExtensionKind }) {
  const { kind, preset, lists } = props;
  const t = useMessages(agentPresetsMessages);
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const names = presetNames(preset, kind);
  const installed = lists.state === "ready" ? (lists.data[kind] ?? []) : null;
  const byId = new Map((installed ?? []).map((item) => [item.id, item]));
  // Missing: a name the folder's list lacks, or one the launch's own reckoning says it would go without (a project server
  // not approved). Until the lists are read, every name stands among the others.
  const missingNames = new Set(names.filter((name) => (installed !== null && !byId.has(name)) || missingFor(props.missing, MISSING_KIND[kind], name) !== undefined));
  const present = names.filter((name) => !missingNames.has(name));
  const count = names.length + (kind === "mcp" ? preset.carriedMcpServers.length : 0);
  // Nothing of this kind, a server it carries counted: "None" says so on the kind's own line, in the count's place.
  // What its plugins bring is on too, as the whole list counts it: said apart, since the preset does not name it. Until the
  // folder's lists are read, a preset with a plugin on may load more than it names: no "None" yet.
  const follows = withPlugins(installed ?? [], preset);
  const none = count === 0 && follows.length === 0 && !editing && (installed !== null || preset.plugins.length === 0);
  const label = t.kinds[kind];
  const close = () => {
    setEditing(false);
    // Back on the button that opened it, which now says Edit again.
    window.setTimeout(() => edit.current?.focus(), 0);
  };
  return (
    <div data-kit={kind} aria-labelledby={titleId} role="group" className="flex flex-col gap-1.5 px-3 py-2">
      <div className="flex min-h-7 items-center gap-2">
        <h5 id={titleId} className="text-(length:--text-ui) leading-5 font-medium text-dp-text">
          {label}
        </h5>
        {count > 0 && (
          <span data-kit-count className="font-mono text-xs text-dp-text-3 tabular-nums">
            {count}
          </span>
        )}
        {follows.length > 0 && <span data-kit-follows className="text-xs text-dp-text-3">{t.kit.withPlugins(follows.length)}</span>}
        {none && <span className="min-w-0 text-(length:--text-ui) leading-5 text-dp-text-3">{t.kit.none[kind]}</span>}
        {missingNames.size > 0 && !editing && (
          <span className="flex items-center gap-1 text-xs text-dp-text-2">
            <TriangleAlert aria-hidden className="size-3.5 text-dp-wait" />
            {t.missing.count(missingNames.size)}
          </span>
        )}
        {/* Which plugins there are to turn on is Settings › Plugins' to say: the way there, while the list is open. */}
        {kind === "plugins" && editing && (
          <Button type="button" variant="ghost" size="sm" data-manage-plugins onClick={() => void openSettings("plugins")} className="ml-auto text-dp-text-2 hover:text-dp-text">
            {t.kit.managePlugins}
          </Button>
        )}
        <Button
          ref={edit}
          type="button"
          variant={editing ? "outline" : "ghost"}
          size="sm"
          data-kit-edit={kind}
          aria-expanded={editing}
          aria-label={editing ? undefined : names.length > 0 ? t.kit.editLabel(label) : t.kit.addLabel(label)}
          onClick={() => (editing ? close() : setEditing(true))}
          className={cn(!(kind === "plugins" && editing) && "ml-auto", !editing && "text-dp-text-2 hover:text-dp-text")}
        >
          {editing ? t.kit.done : names.length > 0 ? t.kit.edit : t.kit.add}
        </Button>
      </div>
      {editing ? (
        <KitPicker {...props} onClose={close} />
      ) : (
        <>
          {present.length + follows.length > 0 && (
            <ul aria-label={label} className="flex flex-wrap gap-1">
              {present.map((name) => {
                const item = byId.get(name);
                return (
                  <li
                    key={name}
                    data-kit-item={name}
                    // The whole name and what it does, on hover: the chip holds the short name alone.
                    title={[name, item?.description].filter(Boolean).join("\n")}
                    className={KIT_CHIP}
                  >
                    <span className="truncate">{shortName(kind, item?.name ?? name)}</span>
                  </li>
                );
              })}
              {follows.map((item) => (
                <li
                  key={`with:${item.id}`}
                  data-kit-follow-item={item.id}
                  title={[item.name, item.description, t.kit.follows(item.plugin ?? "")].filter(Boolean).join("\n")}
                  className={cn(KIT_CHIP, "bg-transparent text-dp-text-3")}
                >
                  <span className="truncate">{item.name}</span>
                </li>
              ))}
            </ul>
          )}
          {missingNames.size > 0 && <MissingRows kind={kind} names={[...missingNames]} missing={props.missing} />}
        </>
      )}
      {kind === "mcp" && presetTakes(preset.agent, "carried") && <CarriedServers projectId={props.projectId} preset={preset} missing={props.missing} />}
    </div>
  );
}

/** What the preset names that this folder lacks: each name, why, and the install there is (a plugin's own). */
function MissingRows({ kind, names, missing }: { kind: ExtensionKind; names: readonly string[]; missing: PresetMissing[] | null }) {
  const t = useMessages(agentPresetsMessages);
  return (
    <div data-kit-missing>
      <ul aria-label={t.kit.missing} className="flex flex-col">
        {names.map((name) => {
          const reported = missingFor(missing, MISSING_KIND[kind], name);
          const install = kind === "plugins" && canInstallPlugin(name);
          return (
            <li key={name} data-preset-missing-item={name} className="flex min-h-7 items-center gap-2">
              <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-wait" />
              <span className="min-w-0 flex-1 text-(length:--text-ui) leading-5">
                <span className="font-mono text-xs text-dp-text">{name}</span>
                <span className="text-dp-text-2"> · {missingText(reported, t.missing)}</span>
              </span>
              {install && (
                <Hint label={t.missing.installPluginLabel(name)}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-label={t.missing.installPluginLabel(name)}
                    onClick={() => void installPresetPlugin(name)}
                    className="shrink-0 font-normal text-dp-text-2 hover:text-dp-text"
                  >
                    {t.missing.installPlugin}
                  </Button>
                </Hint>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * A kind's whole list, in place of its names (the edit panel's list, `ExtensionListView`, in the preset's look: a box
 * before each name): what this folder has, what the preset turns on first, in the order it had when the list opened, so
 * a row never moves under the pointer; then each name the folder lacks, missing and still on. Escape, Done, close it.
 */
function KitPicker(props: Parameters<typeof PresetKit>[0] & { kind: ExtensionKind; onClose: () => void }) {
  const { kind, preset, projectId, lists } = props;
  const t = useMessages(agentPresetsMessages);
  const c = useMessages(canvasMessages);
  const s = c.selection;
  // The order the rows had when the list opened: what is on first. New rows (a list read again) go after.
  const [order, setOrder] = useState<readonly string[] | null>(null);
  const ready = lists.state === "ready";
  const rows = ready ? presetRows(kind, lists.data[kind] ?? [], preset) : null;
  const words = {
    ownServer: s.ownServerAlwaysOn,
    followsPlugin: s.followsPlugin,
    pluginOff: s.offWithPlugin,
    missing: (m: PresetMissing | undefined) => missingText(m, t.missing),
  };
  const isOn = (item: ExtensionItem) => rows?.missingNames.has(item.id) || presetRowState(kind, item, preset, words).on;
  // Before the paint: the rows never show in the folder's order first.
  useLayoutEffect(() => {
    if (order !== null || !rows) return;
    setOrder([...rows.items.filter(isOn), ...rows.items.filter((item) => !isOn(item))].map((item) => item.id));
    // Once, when the rows are first there: the order holds while the list is open.
  }, [order, rows]);

  const onKeyDown = (event: KeyboardEvent) => {
    // The search's own Escape clears it first (it marks the event).
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    props.onClose();
  };
  const body = () => {
    if (lists.state === "loading") return <Note>{t.kit.reading}</Note>;
    if (lists.state === "error") return <InlineProblem place="row" title={s.listFailed} next={s.listNext} error={lists.message} action={{ label: s.retry, onClick: props.onRetryLists }} />;
    const { items, missingNames } = rows!;
    const unlisted = <Note>{s.notListed[kind]}</Note>;
    if (items.length === 0) {
      return (
        <div className="flex flex-col gap-2">
          <Note>{s.empty[kind](folderName(props.cwd))}</Note>
          {unlisted}
        </div>
      );
    }
    const at = new Map((order ?? []).map((id, index) => [id, index]));
    const sorted = [...items].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity));
    const save = (shown: readonly ExtensionItem[], on: boolean) => void savePreset(projectId, preset.id, (latest) => presetSwitch(latest, kind, shown, on));
    return (
      <ExtensionListView
        kind={kind}
        items={sorted}
        stateOf={(item) => {
          const reported = missingFor(props.missing, MISSING_KIND[kind], item.id);
          // A plugin this PC lacks offers its CLI's own install, in a terminal in plain sight.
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
  };
  return (
    // A long list scrolls in its own frame: the page around it, and its Done, stay in reach.
    <div data-kit-picker={kind} onKeyDown={onKeyDown} className="flex max-h-[min(30rem,60vh)] min-h-0 flex-col">
      {body()}
    </div>
  );
}
