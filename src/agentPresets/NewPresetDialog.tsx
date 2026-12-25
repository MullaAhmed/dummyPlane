import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, Search, TriangleAlert } from "lucide-react";
import { canvasMessages } from "@/canvas/messages";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FLEET_TYPE_TEMPLATES } from "@/fleetTypes/templates";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { modelLabel } from "@/mission/router";
import { SETTING_HINT } from "@/settings/parts";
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

/** The fleet type each role stands under in the list: the first that names it, as a fixer serves several. */
const FLEET_OF: ReadonlyMap<string, string> = new Map([...FLEET_TYPE_TEMPLATES].reverse().flatMap((fleet) => fleet.type.roles.flatMap((role) => (role.presetTemplateId ? [[role.presetTemplateId, fleet.type.name] as const] : []))));

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * "New preset…" (docs/design/agent-presets.md): a blank preset or one of the templates, picked in a list on the left
 * and read on the right before anything is added: what it is for, its model and effort, its kit by name, its
 * instructions, and what this PC lacks of it. It replaced the section's Templates tab, its gallery of 23 cards and the
 * dialog each card opened, and the pop-up's template menu: one place to start a preset from. A window, in the middle; each
 * of its two columns scrolls once, and one left edge runs through the title, the search and the rows. Arrows move through the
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
  const field = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const listId = useId();
  // Each opening starts on what it was asked for, the search empty.
  useEffect(() => {
    if (!props.open) return;
    setChosen(props.initial);
    setQuery("");
  }, [props.open, props.initial]);

  // Another template is read from its top.
  useEffect(() => {
    if (pane.current) pane.current.scrollTop = 0;
  }, [chosen]);

  const needle = query.trim().toLowerCase();
  const matches = (template: AgentPresetTemplate) =>
    !needle || [template.preset.name, template.description(t), t.templateShorts[template.id] ?? ""].some((text) => text.toLowerCase().includes(needle));
  const shown = props.templates.filter(matches);
  const general = shown.filter((template) => !FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  const roles = shown.filter((template) => FLEET_ROLE_TEMPLATE_IDS.has(template.id));
  // The roles by the fleet they are for, in the fleets' order; one no fleet names comes last.
  const groups = [
    { label: t.templateGroups.general, items: general },
    ...FLEET_TYPE_TEMPLATES.map((fleet) => ({ label: t.templateGroups.fleet(fleet.type.name), items: roles.filter((x) => FLEET_OF.get(x.id) === fleet.type.name) })),
    { label: t.templateGroups.roles, items: roles.filter((x) => !FLEET_OF.has(x.id)) },
  ].filter((group) => group.items.length > 0);
  // The order the arrows walk: the blank one (while no search hides it), then the templates as listed.
  const order = [...(needle ? [] : [BLANK]), ...groups.flatMap((group) => group.items.map((x) => x.id))];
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
        "flex cursor-pointer flex-col rounded-md px-2.5 py-1.5 outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset",
        chosen === id && "bg-dp-accent-soft dp-on-soft hover:bg-dp-accent-soft",
      )}
    >
      <span className="text-(length:--text-ui) leading-5 font-medium text-dp-text">{name}</span>
      <span className="text-xs leading-4 text-dp-text-3 first-letter:uppercase">{short}</span>
    </li>
  );
  const group = (label: string, items: readonly AgentPresetTemplate[]) => (
    <li key={label} role="presentation" className="pt-5 first:pt-1">
      <p className="px-2.5 pb-1.5 text-xs text-dp-text-3">{label}</p>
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
        // Escape empties a search first, and closes the dialog after.
        onEscapeKeyDown={(event) => {
          if (query === "" || document.activeElement !== field.current) return;
          event.preventDefault();
          setQuery("");
        }}
        // The veil and the shadow set a window apart: a softer edge than a menu's, which has only its line.
        className="flex h-[min(44rem,calc(100dvh-120px))] flex-col gap-0 overflow-hidden border-[color-mix(in_srgb,var(--dp-line-strong)_35%,transparent)]! p-0 sm:max-w-[min(56rem,calc(100%-2rem))] [&>[data-slot=dialog-close]]:top-4 [&>[data-slot=dialog-close]]:right-3.5"
      >
        <DialogHeader className="gap-1 border-b border-dp-line px-5 py-4">
          <DialogTitle>{n.title}</DialogTitle>
          <DialogDescription className="text-(length:--text-ui) leading-5">{n.description}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-64 shrink-0 flex-col border-r border-dp-line md:w-72">
            <div className="relative mx-2.5 mt-3 mb-2 shrink-0">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-dp-text-3" />
              <Input
                ref={field}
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
                className="border-dp-line bg-dp-field pl-8"
              />
            </div>
            <ul ref={list} id={listId} role="listbox" aria-label={n.choices} onKeyDown={onListKey} className="min-h-0 flex-1 scroll-py-2 overflow-y-auto pr-0.5 pb-3 pl-2.5 [scrollbar-gutter:stable]">
              {!needle && row(BLANK, n.blank, n.blankShort)}
              {groups.map((x) => group(x.label, x.items))}
              {order.length === 0 && (
                <li role="presentation" className="flex flex-col items-start gap-2 px-2.5 py-1.5">
                  <p className="max-w-full text-(length:--text-ui) leading-5 break-words text-dp-text-2">{n.noMatch(query.trim())}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      field.current?.focus();
                    }}
                  >
                    {n.clearSearch}
                  </Button>
                </li>
              )}
            </ul>
          </div>
          {/* It scrolls, so it takes the keyboard. */}
          <div
            ref={pane}
            role="region"
            aria-label={n.preview}
            tabIndex={visible ? 0 : -1}
            data-template-preview={visible ? (isBlank ? BLANK : template.id) : ""}
            className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5 outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset"
          >
            {!visible ? null : isBlank ? (
              <div className="flex max-w-prose flex-col gap-5">
                <PreviewHead name={n.blank} line={n.blankBody} />
                <dl className={FACTS}>
                  <Fact label={t.templates.model}>{t.general.routerDecides}</Fact>
                  <Fact label={t.templates.kit}>{n.blankKit}</Fact>
                </dl>
              </div>
            ) : (
              <TemplatePreview template={template} presets={props.presets} cwd={props.cwd} />
            )}
          </div>
        </div>
        <DialogFooter className="mx-0 mb-0 px-5 py-3">
          <QuietButton onClick={props.onClose}>{t.cancel}</QuietButton>
          <AccentButton size="lg" data-template-add="" disabled={!visible} onClick={confirm}>
            {isBlank ? n.createBlank : n.add}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The facts of what is chosen: their names in one column, what they are in the other. */
const FACTS = "grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-(length:--text-ui) leading-6";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-dp-text-3">{label}</dt>
      <dd className="min-w-0 text-dp-text">{children}</dd>
    </>
  );
}

/** What is chosen and what it is for: said aloud as the arrows move, the rest is there to read. */
function PreviewHead({ name, line, children }: { name: string; line: string; children?: ReactNode }) {
  return (
    <div aria-live="polite" className="flex flex-col gap-1.5">
      <h3 className="text-lg leading-6 font-semibold text-balance text-dp-text">{name}</h3>
      <p className={SETTING_HINT}>{line}</p>
      {children}
    </div>
  );
}

/**
 * The instructions as the agent gets them, every character kept: only a line's own mark (`#`, `-`) becomes its look. Not
 * the Markdown reader: it took the underscores out of a tool's name (`mcp__playwright__…`).
 */
function Instructions({ text }: { text: string }) {
  return (
    <div data-template-instructions="" className="text-(length:--text-ui) leading-5 break-words text-dp-text-2">
      {text.split("\n").map((line, i) => {
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        if (heading) return <h5 key={i} className="pt-2 pb-1 font-medium text-dp-text">{heading[1]}</h5>;
        const item = /^(\s*)[-*]\s+(.*)$/.exec(line);
        if (item)
          return (
            <p key={i} className="grid grid-cols-[1rem_minmax(0,1fr)] pb-1" style={item[1] ? { marginLeft: `${item[1].length / 2}rem` } : undefined}>
              <span aria-hidden>•</span>
              <span className="whitespace-pre-wrap">{item[2]}</span>
            </p>
          );
        return line.trim() ? <p key={i} className="pb-1 whitespace-pre-wrap">{line}</p> : <div key={i} className="h-2" />;
      })}
    </div>
  );
}

/** What a template sets up, read before it is added: its line, model and effort, kit by name, what this PC lacks of it, instructions. */
function TemplatePreview({ template, presets, cwd }: { template: AgentPresetTemplate; presets: readonly AgentPreset[]; cwd: string }) {
  const t = useMessages(agentPresetsMessages);
  const sel = useMessages(canvasMessages).selection;
  const m = t.templates;
  const preset = templatePreset(template);
  const missing = usePresetMissing(cwd, preset);
  const here = presets.some((p) => sameName(p.name, preset.name));
  const kinds = [
    { label: t.kinds.skills, names: preset.skills },
    { label: t.kinds.plugins, names: preset.plugins.map((id) => id.split("@")[0] || id) },
    { label: t.kinds.mcp, names: [...preset.mcpServers, ...preset.carriedMcpServers.map((s) => s.name)] },
    { label: t.kinds.agents, names: preset.subagents },
  ].filter((kind) => kind.names.length > 0);
  return (
    <div className="flex max-w-prose flex-col gap-5">
      <PreviewHead name={preset.name} line={template.description(t)}>
        {here && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-dp-text-2">
            <span data-template-here className={cn("shrink-0", MARK)}>
              {t.gallery.here}
            </span>
            {t.create.hereNext(freeName(preset.name, presets))}
          </p>
        )}
      </PreviewHead>
      <dl className={FACTS}>
        <Fact label={m.model}>{preset.model ? modelLabel(preset.model) : t.general.routerDecides}</Fact>
        {preset.effort && <Fact label={m.effort}>{sel.efforts[preset.effort]}</Fact>}
        {kinds.length === 0 && <Fact label={m.kit}>{t.create.noKit}</Fact>}
        {kinds.map((kind) => (
          <Fact key={kind.label} label={kind.label}>
            <ul className="flex flex-wrap gap-1.5">
              {kind.names.map((name) => (
                <li key={name} className={KIT_CHIP}>
                  <span className="truncate">{name}</span>
                </li>
              ))}
            </ul>
          </Fact>
        ))}
      </dl>
      <section data-template-missing aria-live="polite" className="text-(length:--text-ui) leading-5 empty:hidden">
        {missing === null ? (
          <p className="text-dp-text-3">{m.checking}</p>
        ) : missing.length > 0 ? (
          <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 rounded-lg bg-dp-card px-3.5 py-3">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 text-dp-wait" />
            <div className="flex flex-col gap-0.5">
              <p className="font-medium text-dp-text">{m.missingHere(missing.length)}</p>
              <p className="text-pretty text-dp-text-2">{m.missingNext(missing.length)}</p>
              <ul className="flex flex-col gap-2 pt-2">
                {missing.map((item) => (
                  <li key={`${item.kind}:${item.name}`} data-missing-item={item.name}>
                    <p className="font-mono text-xs leading-5 break-all text-dp-text">{item.name}</p>
                    <p className="text-pretty text-dp-text-2">{missingText(item, t.missing)}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          kinds.length > 0 && (
            <p className="flex items-center gap-2.5 text-dp-text-2">
              <Check aria-hidden className="size-4 shrink-0 text-dp-ok" />
              {m.allHere}
            </p>
          )
        )}
      </section>
      {preset.instructions.trim() && (
        <section className="flex flex-col gap-3 border-t border-dp-line pt-5">
          <h4 className="text-sm font-semibold text-dp-text">{t.create.instructions}</h4>
          <Instructions text={preset.instructions.trim()} />
        </section>
      )}
    </div>
  );
}
