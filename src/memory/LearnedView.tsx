import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Lightbulb, Pencil, RotateCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { logError, toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { EmptyPane } from "@/settings/parts";
import { AccentButton, IconButton } from "@/shell/buttons";
import { BAR_FIELD, errorText } from "@/studio/parts";
import { aboutOf, dayOf, daysOld, groupFacts, searchFacts } from "./facts";
import { MAX_ABOUT_CHARS, MAX_FACT_CHARS, MAX_FACTS, memoryLearned, memoryRemoveFact, memoryWriteFact, type Fact, type FactList } from "./ipc";
import { memoryChanged, showMemoryView, useMemoryUi } from "./memoryStore";
import { memoryMessages } from "./messages";

/** A fact this old may no longer be true: its age is said beside its day. Nothing is pruned by itself. */
const OLD_DAYS = 90;

/** When the user last looked at what agents learned in a project: what was saved since shows heavier, once. */
const seenKey = (projectId: string) => `memory.seen.${projectId}`;

function Row({ fact, fresh, projectId, onChanged }: { fact: Fact; fresh: boolean; projectId: string; onChanged: () => void }) {
  const t = useMessages(memoryMessages).learned;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(fact.text);
  const [about, setAbout] = useState(aboutOf(fact.about));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const problemId = useId();
  const length = [...text.trim()].length;
  const age = daysOld(fact.at, Date.now());

  const open = () => {
    setText(fact.text);
    setAbout(aboutOf(fact.about));
    setProblem(null);
    setEditing(true);
  };
  /** Gives the edit up: the keyboard goes back to the pencil that opened it. */
  const close = () => {
    setEditing(false);
    setProblem(null);
    requestAnimationFrame(() => pencil.current?.focus());
  };

  const save = async () => {
    if (length === 0) return setProblem(t.emptyText);
    if (length > MAX_FACT_CHARS) return setProblem(t.tooLong(length, MAX_FACT_CHARS));
    setSaving(true);
    try {
      // The user corrects a fact; who found it and when stay.
      const written = await memoryWriteFact(projectId, fact.name, { by: fact.by, at: fact.at, about: aboutOf(about), text: text.trim() }, fact.version);
      if (written.status === "conflict") {
        setProblem(t.changedSince);
        onChanged();
        return;
      }
      setEditing(false);
      onChanged();
    } catch (failure) {
      logError(t.saveFailed, failure);
      setProblem(`${t.saveFailed}: ${errorText(failure)}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      const removed = await memoryRemoveFact(projectId, fact.name, fact.version);
      onChanged();
      if (removed.status === "conflict") return;
      toast(t.removed, {
        action: {
          label: t.undo,
          onClick: () =>
            void memoryWriteFact(projectId, fact.name, { by: fact.by, at: fact.at, about: fact.about, text: fact.text }, null)
              .then(onChanged)
              .catch((failure: unknown) => toastError(t.undoFailed, { error: failure })),
        },
      });
    } catch (failure) {
      toastError(t.removeFailed, { error: failure });
    }
  };

  if (editing) {
    return (
      <li data-fact={fact.name} data-editing className="flex flex-col gap-2 px-4 py-3">
        <Textarea
          autoFocus
          aria-label={t.textLabel}
          aria-invalid={problem !== null}
          aria-describedby={problem ? problemId : undefined}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") void save();
          }}
          className="leading-6"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label={t.aboutLabel} placeholder={t.aboutPlaceholder} maxLength={MAX_ABOUT_CHARS} value={about} onChange={(event) => setAbout(event.target.value)} className={cn(BAR_FIELD, "w-48")} />
          <span data-count className={cn("text-xs tabular-nums text-dp-text-3", length > MAX_FACT_CHARS && "text-dp-danger")}>
            {length} / {MAX_FACT_CHARS}
          </span>
          <span className="ml-auto flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              {t.cancel}
            </Button>
            <AccentButton size="sm" disabled={saving} onClick={() => void save()}>
              {t.save}
            </AccentButton>
          </span>
        </div>
        {problem && (
          <p id={problemId} role="alert" className="text-(length:--text-ui) leading-5 text-dp-danger">
            {problem}
          </p>
        )}
      </li>
    );
  }

  return (
    <li data-fact={fact.name} data-fresh={fresh || undefined} className="group/fact flex items-start gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* New since the last look: heavier, as an unread notification is, with the word for a screen reader. */}
        <p className={cn("max-w-[75ch] text-(length:--text-ui) leading-6 text-pretty whitespace-pre-wrap text-dp-text", fresh && "font-semibold")}>
          {fresh && <span className="sr-only">{t.fresh}: </span>}
          {fact.text}
        </p>
        <p className="text-xs text-dp-text-3">
          {t.by(fact.by, dayOf(fact.at)) || t.byHand}
          {age !== null && age >= OLD_DAYS && <span data-old> · {t.old(age)}</span>}
        </p>
      </div>
      {/* Always there for the keyboard and a pointer: shown at rest in the quiet ink, never hidden until hover. */}
      <span className="flex shrink-0 items-center gap-1 text-dp-text-3 group-hover/fact:text-dp-text-2 group-focus-within/fact:text-dp-text-2">
        <IconButton ref={pencil} label={t.edit(fact.name)} hint={t.edit(fact.name)} onClick={open}>
          <Pencil />
        </IconButton>
        <IconButton label={t.remove(fact.name)} hint={t.remove(fact.name)} onClick={() => void remove()}>
          <Trash2 />
        </IconButton>
      </span>
    </li>
  );
}

/**
 * What agents learned in this project (docs/design/memory-panel.md): the facts by subject, the newest first, each
 * with who saved it and when. The user corrects one in place and deletes one with an Undo; agents add them with
 * `remember`, and the list reads again when one does.
 */
export function LearnedView({ projectId }: { projectId: string }) {
  const t = useMessages(memoryMessages).learned;
  const revision = useMemoryUi((s) => s.revision);
  const [list, setList] = useState<FactList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** What was last seen when this visit began; null until read, and for a first visit, which marks nothing. */
  const [seen, setSeen] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setList(await memoryLearned(projectId));
      setFailed(null);
    } catch (failure) {
      logError(t.readFailed, failure);
      setFailed(errorText(failure));
    }
  }, [projectId, t]);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh, revision]);

  // The marks are this visit's: what was saved since the last one. The visit itself is the look.
  useEffect(() => {
    let gone = false;
    void getSetting<unknown>(seenKey(projectId))
      .then((saved) => {
        if (!gone && typeof saved === "string") setSeen(saved);
      })
      .catch(() => undefined)
      .finally(() => void setSetting(seenKey(projectId), new Date().toISOString()).catch(() => undefined));
    return () => {
      gone = true;
    };
  }, [projectId]);

  const changed = useCallback(() => {
    memoryChanged();
  }, []);

  const facts = list?.facts ?? [];
  const groups = useMemo(() => groupFacts(searchFacts(facts, query)), [facts, query]);

  if (failed !== null && list === null) return <InlineProblem title={t.readFailed} next={t.readNext} error={failed} action={{ label: t.refresh, onClick: () => void refresh() }} />;
  if (list === null) return <EmptyState grace>{t.reading}</EmptyState>;
  if (facts.length === 0) {
    return (
      <EmptyPane
        data-memory-learned="empty"
        icon={Lightbulb}
        title={t.emptyTitle}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => showMemoryView("instructions")}>
            {t.toInstructions}
          </Button>
        }
      >
        {t.empty}
      </EmptyPane>
    );
  }

  return (
    <div data-memory-learned className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-6">
        <div className="flex items-center gap-3">
          <Input aria-label={t.searchLabel} placeholder={t.searchPlaceholder(facts.length)} value={query} onChange={(event) => setQuery(event.target.value)} className={cn(BAR_FIELD, "max-w-xs flex-1")} />
          <span data-total className="ml-auto text-xs tabular-nums text-dp-text-3">
            {t.total(facts.length, MAX_FACTS)}
          </span>
          <IconButton label={t.refresh} onClick={() => void refresh()}>
            <RotateCw />
          </IconButton>
        </div>
        {failed !== null && <InlineProblem place="row" role="status" title={t.readFailed} next={t.readNext} error={failed} />}
        {groups.length === 0 ? (
          <EmptyState place="list">{t.noResult}</EmptyState>
        ) : (
          groups.map((group) => (
            <section key={group.about} data-about={group.about} className="flex flex-col gap-2">
              <h3 className="dp-label">{group.about}</h3>
              <ul className="divide-y divide-dp-line rounded-lg border border-dp-line">
                {group.facts.map((fact) => (
                  <Row key={`${fact.name}:${fact.version}`} fact={fact} fresh={seen !== null && fact.at > seen} projectId={projectId} onChanged={changed} />
                ))}
              </ul>
            </section>
          ))
        )}
        <p className="text-xs text-dp-text-3">
          {t.where}
          {list.skipped > 0 && ` · ${t.skipped(list.skipped)}`}
        </p>
      </div>
    </div>
  );
}
