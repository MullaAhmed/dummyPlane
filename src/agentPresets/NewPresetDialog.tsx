import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Search, TriangleAlert } from "lucide-react";
import { canvasMessages } from "@/canvas/messages";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { LIST_GROUP_LABEL, SETTING_HINT } from "@/settings/parts";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { MARK } from "./Marks";
import { agentPresetsMessages } from "./messages";
import { freeName, missingText } from "./presetLists";
import { KIT_CHIP } from "./PresetKit";
import { usePresetMissing } from "./presetMissing";
import { FLEET_ROLE_TEMPLATE_IDS, templatePreset, type AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

/** The blank preset's place in the dialog's list, before the templates. */
export const BLANK = "blank";

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * "New preset…" (docs/design/agent-presets.md): a blank preset or one of the templates, picked in a list on the left
 * and read on the right before anything is added: what it is for, its model and effort, its kit by name, its
 * instructions, and what this PC lacks of it. It replaced the section's Templates tab, its gallery of 23 cards and the
 * dialog each card opened, and the pop-up's template menu: one place to start a preset from. Arrows move through the
 * list, Enter adds what is chosen; nothing is added until then. `initial`: what is chosen when it opens (the blank one,
 * or a template the pop-up named).
 */
export function NewPresetDialog(props: {
  open: boolean;
  initial: string;
  templates: readonly AgentPresetTemplate[];
  presets: readonly AgentPreset[];
  cwd: string;
  onCreateBlank: () => void;
  onAdd: (template: AgentPresetTemplate) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const t = useMessages(agentPresetsMessages);
  const n = t.create;
  const [chosen, setChosen] = useState(props.initial);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  // Each opening starts on what it was asked for, the search empty.
  useEffect(() => {
    if (!props.open) return;
    setChosen(props.initial);
    setQuery("");
  }, [props.open, props.initial]);

  const needle = query.trim().toLowerCase();
  const matches = (template: AgentPresetTemplate) =>
    !needle || [template.preset.name, template.description(t), t.templateShorts[template.id] ?? ""].some((text) => text.toLowerCase().includes(needle));
  const shown = props.templates.filter(matches);
  const general = shown.filter((template) => !FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  const roles = shown.filter((template) => FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  // The order the arrows walk: the blank one (while no search hides it), then the templates as listed.
  const order = [...(needle ? [] : [BLANK]), ...general.map((x) => x.id), ...roles.map((x) => x.id)];
  const template = props.templates.find((x) => x.id === chosen);
  const isBlank = chosen === BLANK || !template;
  // What is chosen shows in the list: a search that matches nothing leaves nothing to add, and the button says so.
  const visible = order.includes(chosen);

  const confirm = () => {
    // Closing, its list still drawn while it fades: a held Enter must not add a second one.
    if (!props.open || !visible) return;
    if (isBlank) props.onCreateBlank();
    else props.onAdd(template);
  };
  const move = (to: string) => {
    setChosen(to);
    list.current?.querySelector<HTMLElement>(`[data-template="${CSS.escape(to)}"]`)?.focus();
  };
  const onListKey = (event: KeyboardEvent) => {
    const at = order.indexOf(chosen);
    const next =
      event.key === "ArrowDown" ? order[Math.min(order.length - 1, at + 1)] : event.key === "ArrowUp" ? order[Math.max(0, at - 1)] : event.key === "Home" ? order[0] : event.key === "End" ? order[order.length - 1] : undefined;
    if (next) {
      event.preventDefault();
      move(next);
    } else if (event.key === "Enter") {
      event.preventDefault();
      confirm();
    }
  };
  const row = (id: string, name: string, short: string) => (
    <li
      key={id}
      role="option"
      data-template={id}
      aria-selected={chosen === id}
      tabIndex={chosen === id ? 0 : -1}
      onClick={() => setChosen(id)}
      onDoubleClick={confirm}
      className={cn(
        "flex cursor-pointer flex-col rounded-md px-2 py-1.5 outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset",
        chosen === id && "bg-dp-accent-soft dp-on-soft hover:bg-dp-accent-soft",
      )}
    >
      <span className="text-(length:--text-ui) leading-5 text-dp-text">{name}</span>
      <span className="text-xs leading-4 text-dp-text-3">{short}</span>
    </li>
  );
  const group = (label: string, items: readonly AgentPresetTemplate[]) =>
    items.length > 0 && (
      <li role="presentation">
        <p className={LIST_GROUP_LABEL}>{label}</p>
        <ul role="group" aria-label={label} className="flex flex-col">
          {items.map((x) => row(x.id, x.preset.name, t.templateShorts[x.id] ?? x.description(t)))}
        </ul>
      </li>
    );

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        data-new-preset-dialog=""
        onCloseAutoFocus={props.onCloseAutoFocus}
        // The list takes the keyboard on what is chosen, so the arrows and Enter work at once.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          window.setTimeout(() => list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus(), 0);
        }}
        className="flex h-[min(42rem,calc(100dvh-120px))] flex-col gap-0 p-0 sm:max-w-3xl"
      >
        <DialogHeader className="border-b border-dp-line px-4 pt-4 pb-3">
          <DialogTitle>{n.title}</DialogTitle>
          <DialogDescription>{n.description}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-60 shrink-0 flex-col border-r border-dp-line sm:w-64">
            <div className="relative shrink-0 p-2">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-dp-text-3" />
              <Input
                aria-label={n.search}
                aria-controls={listId}
                placeholder={n.search}
                value={query}
                spellCheck={false}
                onChange={(e) => {
                  const next = e.currentTarget.value;
                  setQuery(next);
                  // What is chosen stays chosen while it still shows; else the first that does.
                  const q = next.trim().toLowerCase();
                  const still = props.templates.filter((x) => !q || [x.preset.name, x.description(t), t.templateShorts[x.id] ?? ""].some((s) => s.toLowerCase().includes(q)));
                  // Nothing matches: what was chosen stays, unseen, and nothing can be added until the search shows something.
                  if (!(chosen === BLANK && !q) && !still.some((x) => x.id === chosen) && still.length > 0) setChosen(still[0].id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    move(order[0] ?? BLANK);
                  }
                  if (e.key === "Enter" && visible) {
                    e.preventDefault();
                    confirm();
                  }
                }}
                className="h-7 pl-7"
              />
            </div>
            <ul ref={list} id={listId} role="listbox" aria-label={n.choices} onKeyDown={onListKey} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {!needle && row(BLANK, n.blank, n.blankShort)}
              {group(t.templateGroups.general, general)}
              {group(t.templateGroups.roles, roles)}
              {order.length === 0 && <li className="px-2 py-1.5 text-xs text-dp-text-3">{n.noMatch(query.trim())}</li>}
            </ul>
          </div>
          <div data-template-preview={visible ? (isBlank ? BLANK : template.id) : ""} aria-live="polite" className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {!visible ? null : isBlank ? (
              <div className="flex max-w-prose flex-col gap-2">
                <h3 className="text-base font-medium text-dp-text">{n.blank}</h3>
                <p className={SETTING_HINT}>{n.blankBody}</p>
              </div>
            ) : (
              <TemplatePreview template={template} presets={props.presets} cwd={props.cwd} />
            )}
          </div>
        </div>
        <DialogFooter className="mx-0 mb-0">
          <QuietButton onClick={props.onClose}>{t.cancel}</QuietButton>
          <AccentButton size="lg" data-template-add="" disabled={!visible} onClick={confirm}>
            {isBlank ? n.createBlank : n.add}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What a template sets up, read before it is added: its line, model and effort, kit by name, instructions, and what this PC lacks. */
function TemplatePreview({ template, presets, cwd }: { template: AgentPresetTemplate; presets: readonly AgentPreset[]; cwd: string }) {
  const t = useMessages(agentPresetsMessages);
  const sel = useMessages(canvasMessages).selection;
  const m = t.templates;
  const preset = templatePreset(template);
  const missing = usePresetMissing(cwd, preset);
  const here = presets.some((p) => sameName(p.name, preset.name));
  const facts = [preset.model ? m.model(modelLabel(preset.model)) : t.general.routerDecides, preset.effort && m.effort(sel.efforts[preset.effort])].filter(Boolean).join(" · ");
  const kinds = [
    { label: t.kinds.skills, names: preset.skills },
    { label: t.kinds.plugins, names: preset.plugins.map((id) => id.split("@")[0] || id) },
    { label: t.kinds.mcp, names: [...preset.mcpServers, ...preset.carriedMcpServers.map((s) => s.name)] },
    { label: t.kinds.agents, names: preset.subagents },
  ].filter((kind) => kind.names.length > 0);
  return (
    <div className="flex max-w-prose flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <h3 className="min-w-0 flex-1 text-base font-medium text-dp-text">{preset.name}</h3>
          {here && (
            <span data-template-here className={cn("mt-0.5 shrink-0", MARK)}>
              {t.gallery.here}
            </span>
          )}
        </div>
        <p className={SETTING_HINT}>{template.description(t)}</p>
        {here && <p className="text-xs text-dp-text-3">{t.create.hereNext(freeName(preset.name, presets))}</p>}
      </div>
      <section className="flex flex-col gap-2">
        <h4 className="dp-label">{m.includes}</h4>
        <p className="text-(length:--text-ui) leading-5 text-dp-text">{facts}</p>
        {kinds.length === 0 ? (
          <p className="text-(length:--text-ui) leading-5 text-dp-text-3">{t.create.noKit}</p>
        ) : (
          kinds.map((kind) => (
            <div key={kind.label} className="flex flex-col gap-1">
              <p className="text-xs text-dp-text-2">
                {kind.label} <span className="font-mono text-dp-text-3 tabular-nums">{kind.names.length}</span>
              </p>
              <ul className="flex flex-wrap gap-1.5">
                {kind.names.map((name) => (
                  <li key={name} className={KIT_CHIP}>
                    <span className="truncate">{name}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
      <section data-template-missing className="flex flex-col gap-1">
        {missing === null ? (
          <p className="text-xs text-dp-text-3">{m.checking}</p>
        ) : missing.length === 0 ? (
          <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{m.allHere}</p>
        ) : (
          <>
            <p className="flex items-center gap-1 text-(length:--text-ui) leading-5 text-dp-text">
              <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-wait" />
              {m.missingHere(missing.length)}
            </p>
            <ul className="flex flex-col gap-1">
              {missing.map((item) => (
                <li key={`${item.kind}:${item.name}`} data-missing-item={item.name} className="text-xs">
                  <span className="font-mono text-dp-text">{item.name}</span>
                  <span className="text-dp-text-2"> · {missingText(item, t.missing)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {preset.instructions.trim() && (
        <section className="flex flex-col gap-1">
          <h4 className="dp-label">{t.create.instructions}</h4>
          <p className="max-h-48 overflow-y-auto rounded-md border border-dp-line px-3 py-2 text-(length:--text-ui) leading-5 whitespace-pre-wrap text-dp-text-2">{preset.instructions.trim()}</p>
        </section>
      )}
    </div>
  );
}
