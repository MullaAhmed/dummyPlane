import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { CircleDot, SignalHigh, SignalLow, SignalMedium, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { dueOf, type CardDraft, type DuePreset } from "@/kanban/board";
import { cn } from "@/lib/utils";
import { KANBAN_PRIORITIES, type KanbanCard, type KanbanPriority } from "@/nodes/types";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { kanbanBoardMessages } from "./boardMessages";
import type { kanbanNodeMessages } from "./messages";

type Messages = typeof kanbanNodeMessages;

/**
 * A priority's mark: bars that fill as it grows, in the chip's own ink. Not a dot, which is an agent's status,
 * and not the status colours (ok, wait, danger), which would read as one.
 */
const PRIORITY_MARK: Record<Exclude<KanbanPriority, "none">, LucideIcon> = {
  low: SignalLow,
  medium: SignalMedium,
  high: SignalHigh,
};

export function PriorityMark({ priority }: { priority: KanbanPriority }) {
  if (priority === "none") return null;
  const Mark = PRIORITY_MARK[priority];
  return <Mark aria-hidden data-priority-mark className="size-3 shrink-0" />;
}

/** A choice of the card dialog: a hairline, filled with the soft ink once chosen. The due dates and the priorities share it. */
const CHOICE = "gap-1.5 border-dp-line px-2";

const DUE_PRESETS: readonly DuePreset[] = ["today", "tomorrow", "nextWeek"];
/** The due choice "None" in the toggle group, beside the presets. */
const NO_DUE = "none";

/** A card written or changed: the window's, and a browser's (`@/follower/cards/BoardCard`), whose saves go elsewhere. */
export function CardDialog({
  t,
  open,
  title,
  initial,
  onClose,
  onSave,
  onDelete,
  onCreateIssue,
  problem,
}: {
  t: Messages;
  open: boolean;
  title: string;
  initial?: KanbanCard;
  /** For a saved card not linked yet, on a linked board. */
  onCreateIssue?: () => Promise<boolean>;
  onClose: () => void;
  onSave: (draft: CardDraft) => void;
  onDelete?: () => void;
  /** Why what was written is not saved yet: a browser's, whose save the window may refuse. */
  problem?: string | null;
}) {
  const [name, setName] = useState(initial?.title ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [due, setDue] = useState<string | undefined>(initial?.due);
  const [priority, setPriority] = useState<KanbanPriority>(initial?.priority ?? "none");
  const [creating, setCreating] = useState(false);
  // Save found the title empty: said under the field until something is typed in it.
  const [missing, setMissing] = useState(false);
  const titleField = useRef<HTMLInputElement>(null);
  const b = useMessages(kanbanBoardMessages);
  const presetLabel: Record<DuePreset, string> = { today: t.dueToday, tomorrow: t.dueTomorrow, nextWeek: t.dueNextWeek };
  const presets = DUE_PRESETS.map((preset) => ({ preset, date: dueOf(preset) }));
  const custom = due !== undefined && !presets.some((p) => p.date === due);
  const dirty = name !== (initial?.title ?? "") || notes !== (initial?.notes ?? "") || due !== initial?.due || priority !== (initial?.priority ?? "none");

  /** The one way to save, whatever asked for it: without a title it says so and takes the keyboard there. */
  const save = (): boolean => {
    if (!name.trim()) {
      setMissing(true);
      titleField.current?.focus();
      return false;
    }
    onSave({ title: name.trim(), notes, due, priority });
    return true;
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save();
  };

  // Enter adds a line in the notes: Ctrl+Enter (Cmd on a Mac) saves from any field. Not the Enter that ends an IME composition.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    save();
  };

  // "None" and the presets are one choice; a date typed in the field is the choice of none of them.
  const dueChoice = due === undefined ? NO_DUE : (presets.find((p) => p.date === due)?.preset ?? "");
  // What the card carries besides its fields, read-only here: its issue, and the agent on it.
  const context = [
    initial?.github && t.githubIssue(initial.github.repo, initial.github.number),
    initial?.agent && (initial.agentStatus ? t.agentAlert[initial.agentStatus](initial.agent) : t.agentChip(initial.agent)),
  ].filter(Boolean);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-md"
        // A click beside the dialog closes it, unless something was typed: a stray click must not cost the notes.
        // Cancel and Escape still discard, on purpose.
        onInteractOutside={(e) => {
          if (dirty) e.preventDefault();
        }}
        {...(context.length === 0 ? { "aria-describedby": undefined } : {})}
      >
        <form onSubmit={submit} onKeyDown={onKeyDown} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {context.length > 0 && <DialogDescription>{context.join(" · ")}</DialogDescription>}
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="kanban-card-title">{t.cardTitle}</Label>
            <Input
              ref={titleField}
              id="kanban-card-title"
              autoFocus
              value={name}
              placeholder={t.cardTitlePlaceholder}
              onChange={(e) => {
                setName(e.target.value);
                if (e.target.value.trim()) setMissing(false);
              }}
              aria-required
              aria-invalid={missing || undefined}
              aria-describedby={missing ? "kanban-card-title-error" : undefined}
            />
            {missing && (
              <p id="kanban-card-title-error" className="text-(length:--text-ui) leading-5 text-dp-danger">
                {b.titleRequired}
              </p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="kanban-card-notes">{t.notes}</Label>
            {/* Four lines to start with, then it grows with the notes; the user may still resize it. */}
            <Textarea
              id="kanban-card-notes"
              value={notes}
              placeholder={t.notesPlaceholder}
              onChange={(e) => setNotes(e.target.value)}
              className="max-h-60 min-h-24 resize-y py-1.5"
            />
          </div>
          <div className="grid gap-2">
            <Label>{t.due}</Label>
            <div className="flex flex-wrap items-center gap-1.5">
              <ToggleGroup
                type="single"
                aria-label={t.due}
                value={dueChoice}
                onValueChange={(choice) => {
                  if (choice === NO_DUE) setDue(undefined);
                  else if (choice) setDue(presets.find((p) => p.preset === choice)?.date);
                }}
                spacing={1.5}
                className="flex-wrap"
              >
                <ToggleGroupItem value={NO_DUE} variant="choice" size="sm" className={CHOICE}>
                  {t.dueNone}
                </ToggleGroupItem>
                {presets.map(({ preset }) => (
                  <ToggleGroupItem key={preset} value={preset} variant="choice" size="sm" className={CHOICE}>
                    {presetLabel[preset]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              {/* Always the date itself, a preset's too ("Next week" is a day): chosen like a pill only when no preset is. */}
              <Input
                type="date"
                aria-label={t.dueDate}
                value={due ?? ""}
                onChange={(e) => setDue(e.target.value || undefined)}
                className={cn(
                  "h-7 w-auto rounded-md px-2 text-xs md:text-xs",
                  custom ? "border-dp-accent bg-dp-accent-soft text-dp-text" : due ? "text-dp-text" : "text-dp-text-2",
                )}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>{t.priority}</Label>
            {/* The same choices as the due dates above: one h-7 pill, filled once chosen. */}
            <ToggleGroup
              type="single"
              aria-label={t.priority}
              value={priority}
              onValueChange={(p) => p && setPriority(p as KanbanPriority)}
              spacing={1.5}
              className="flex-wrap"
            >
              {KANBAN_PRIORITIES.map((p) => (
                <ToggleGroupItem key={p} value={p} variant="choice" size="sm" className={CHOICE}>
                  <PriorityMark priority={p} />
                  {t.priorities[p]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {/* A field of the card like the others, not a fourth button of the footer, where it crowded Save. */}
          {onCreateIssue && (
            <div className="grid gap-2">
              <Label>{b.github}</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                disabled={creating}
                onClick={async () => {
                  // The issue is made from what the dialog shows: typed changes are saved first.
                  if (!save()) return;
                  setCreating(true);
                  await onCreateIssue();
                  setCreating(false);
                }}
              >
                <CircleDot />
                {creating ? t.github.creatingIssue : t.github.createIssue}
              </Button>
            </div>
          )}
          {problem && (
            <p role="alert" className="text-(length:--text-ui) leading-5 text-dp-danger">
              {problem}
            </p>
          )}
          <DialogFooter>
            {onDelete && (
              <Button type="button" variant="destructive" size="lg" className="sm:mr-auto" onClick={onDelete}>
                {t.remove}
              </Button>
            )}
            <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
            {/* Enabled: a save says what is missing and focuses the title, where a greyed button would not. */}
            <AccentButton type="submit" size="lg" aria-keyshortcuts="Control+Enter Meta+Enter">
              {t.save}
            </AccentButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
