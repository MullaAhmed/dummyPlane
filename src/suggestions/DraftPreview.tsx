import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { suggestionsMessages } from "./messages";
import type { Draft, MemoryItem, MemoryItemState } from "./types";

/** Lines of a skill's body shown before "Show all". */
export const SKILL_PREVIEW_LINES = 6;

/** A name of a kit or a role, small, on a hairline: `font-mono` for names that are ids (skills, plugins, servers). */
function Chip({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return <span className={cn("rounded-sm border border-dp-line px-1.5 py-px text-xs leading-5 text-dp-text-2", mono && "font-mono")}>{children}</span>;
}

/** A labelled line of the preview: its name at the left in the quiet ink, what it holds beside it. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-baseline gap-x-3">
      <dt className="text-xs leading-5 text-dp-text-3">{label}</dt>
      <dd className="min-w-0 text-xs leading-5 text-dp-text-2">{children}</dd>
    </div>
  );
}

const firstLineOf = (text: string): string => text.split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";

function SkillBody({ body }: { body: string }) {
  const t = useMessages(suggestionsMessages).view;
  const [all, setAll] = useState(false);
  const lines = body.replace(/\s+$/, "").split(/\r?\n/);
  const long = lines.length > SKILL_PREVIEW_LINES;
  const shown = all || !long ? lines : lines.slice(0, SKILL_PREVIEW_LINES);
  return (
    <div className="flex flex-col items-start gap-1">
      <pre data-skill-body className="max-h-72 w-full overflow-auto rounded-sm border border-dp-line bg-dp-field p-2 font-mono text-xs leading-5 whitespace-pre-wrap text-dp-text">
        {shown.join("\n")}
      </pre>
      {long && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="rounded-sm text-xs text-dp-accent-ink underline underline-offset-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
        >
          {all ? t.showLess : t.showAll}
        </button>
      )}
    </div>
  );
}

/** What a memory edit says, in a line or two: its words, never more than the edit holds. */
function ItemText({ item }: { item: MemoryItem }) {
  const t = useMessages(suggestionsMessages).preview.memory;
  switch (item.op) {
    case "add":
      return (
        <>
          <span className="text-(length:--text-ui) leading-5 text-dp-text">{item.text}</span>
          {item.about && <span className="text-xs leading-5 text-dp-text-3">{t.about(item.about)}</span>}
        </>
      );
    case "merge":
      return (
        <>
          <span className="font-mono text-xs leading-5 break-words text-dp-text-3">
            {item.facts.map((fact) => fact.name).join(", ")} <span aria-hidden>→</span>
          </span>
          <span className="text-(length:--text-ui) leading-5 text-dp-text">{item.text}</span>
        </>
      );
    case "forget":
      return (
        <>
          <span className="font-mono text-xs leading-5 break-words text-dp-text">{item.fact.name}</span>
          {item.why && <span className="text-xs leading-5 text-dp-text-2">{item.why}</span>}
        </>
      );
    case "instructions":
      return <span className="text-(length:--text-ui) leading-5 text-dp-text">{item.text}</span>;
  }
}

function opLabel(item: MemoryItem, t: { add: string; merge: (n: number) => string; forget: string; instructions: string }): string {
  switch (item.op) {
    case "add":
      return t.add;
    case "merge":
      return t.merge(item.facts.length);
    case "forget":
      return t.forget;
    case "instructions":
      return t.instructions;
  }
}

/** The memory edits still waiting, each with its own Accept and Dismiss. */
function MemoryItems({ items, busy, onAccept, onDismiss }: { items: readonly MemoryItemState[]; busy: boolean; onAccept: (fingerprint: string) => void; onDismiss: (fingerprint: string) => void }) {
  const t = useMessages(suggestionsMessages);
  const waiting = items.filter((entry) => entry.status === "new");
  return (
    <ul data-memory-items className="flex flex-col divide-y divide-dp-line rounded-md border border-dp-line">
      {waiting.map((entry) => {
        const label = opLabel(entry.item, t.preview.memory);
        return (
          <li key={entry.fingerprint} data-memory-item={entry.item.op} className="flex items-start gap-3 px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-xs leading-5 text-dp-text-3">{label}</span>
              <ItemText item={entry.item} />
            </div>
            <span className="flex shrink-0 items-center gap-1">
              <Button type="button" variant="outline" size="xs" disabled={busy} aria-label={t.preview.memory.acceptItem(label)} onClick={() => onAccept(entry.fingerprint)}>
                {t.view.accept}
              </Button>
              <Button type="button" variant="ghost" size="xs" disabled={busy} aria-label={t.preview.memory.dismissItem(label)} className="text-dp-text-2" onClick={() => onDismiss(entry.fingerprint)}>
                {t.view.dismiss}
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A compact look at what Accept would make (docs/design/suggestions.md, The inbox): a preset's kit and first line of
 * instructions, a fleet type's roles and phases, a skill's first lines, a plugin's id word for word, a memory
 * suggestion's edits. Nothing here is editable: the editors Accept opens are for that.
 */
export function DraftPreview({ draft, busy, onAcceptItem, onDismissItem }: { draft: Draft; busy: boolean; onAcceptItem: (fingerprint: string) => void; onDismissItem: (fingerprint: string) => void }) {
  const t = useMessages(suggestionsMessages).preview;
  switch (draft.kind) {
    case "preset": {
      const kit = [
        ...draft.skills.map((name) => ({ key: `s:${name}`, name })),
        ...draft.plugins.map((name) => ({ key: `p:${name}`, name })),
        ...draft.mcpServers.map((name) => ({ key: `m:${name}`, name })),
      ];
      const line = firstLineOf(draft.instructions);
      return (
        <dl data-draft="preset" className="flex flex-col gap-1.5">
          <Line label={t.kit}>
            {kit.length === 0 ? (
              t.noKit
            ) : (
              <span className="flex flex-wrap gap-1.5">
                {kit.map((entry) => (
                  <Chip key={entry.key} mono>
                    {entry.name}
                  </Chip>
                ))}
              </span>
            )}
          </Line>
          {line && (
            <Line label={t.instructions}>
              <span className="block truncate">{line}</span>
            </Line>
          )}
        </dl>
      );
    }
    case "fleetType":
      return (
        <dl data-draft="fleetType" className="flex flex-col gap-1.5">
          <Line label={t.roles}>
            <span className="flex flex-wrap gap-1.5">
              {draft.roles.map((role) => (
                <Chip key={role.name}>{t.roleChip(role.name, role.maxAtOnce)}</Chip>
              ))}
            </span>
          </Line>
          {draft.phases.length > 0 && <Line label={t.phases}>{t.phasesLine(draft.phases.map((phase) => phase.title))}</Line>}
        </dl>
      );
    case "skill":
      return (
        <div data-draft="skill" className="flex flex-col gap-2">
          <dl className="flex flex-col gap-1.5">
            <Line label={t.skillName}>
              <span className="font-mono text-dp-text">{draft.name}</span>
            </Line>
            {draft.description && <Line label={t.skillWhen}>{draft.description}</Line>}
          </dl>
          <SkillBody body={draft.body} />
        </div>
      );
    case "plugin":
      return (
        <dl data-draft="plugin">
          <Line label={t.plugin}>
            <code className="font-mono break-all text-dp-text">{draft.plugin}</code>
          </Line>
        </dl>
      );
    case "memory":
      return (
        <div data-draft="memory">
          <MemoryItems items={draft.items} busy={busy} onAccept={onAcceptItem} onDismiss={onDismissItem} />
        </div>
      );
  }
}
