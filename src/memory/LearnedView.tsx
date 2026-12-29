import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FolderInput, Lightbulb, Pencil, Trash2 } from "lucide-react";
import { ICONS } from "@/commands/icons";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { logError, toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { EmptyPane, GROUP_HEADING } from "@/settings/parts";
import { AccentButton, IconButton } from "@/shell/buttons";
import { BAR_FIELD, errorText } from "@/studio/parts";
import { FactText } from "./FactText";
import { aboutOf, dayOf, daysOld, launchNames, orderFacts, searchFacts, subjectsOf, type FactOrder, type Subject } from "./facts";
import { MAX_ABOUT_CHARS, MAX_FACT_CHARS, MAX_FACTS, memoryLearned, memoryRemoveFact, memoryWriteFact, type Fact, type FactList } from "./ipc";
import { memoryChanged, showMemoryView, useMemoryUi } from "./memoryStore";
import { memoryMessages } from "./messages";
import { moveFacts } from "./moveFacts";
import { dropUnsavedFact, keepUnsavedFact, unsavedFact } from "./unsavedFact";

/** A fact this old may no longer be true: its age is said beside its day. Nothing is pruned by itself. */
const OLD_DAYS = 90;

/** When the user last looked at what agents learned in a project: what was saved since shows heavier, once. */
const seenKey = (projectId: string) => `memory.seen.${projectId}`;

/** The narrow view's subject picker: Radix keeps the empty value for "none chosen". */
const ALL = "*";

/**
 * Shown at rest only to the keyboard and the pointer over the row, as an agent row's actions are; kept up while one of
 * their menus is open, and always on a screen with no hover.
 */
const REVEAL =
  "opacity-0 transition-[opacity] duration-(--dp-dur-fast) ease-(--dp-ease-out) group-hover/fact:opacity-100 group-focus-within/fact:opacity-100 group-focus-within/fact:transition-none has-data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100";

interface RowProps {
  fact: Fact;
  fresh: boolean;
  /** Under All, each row says its subject; under a subject, the rail does. */
  showSubject: boolean;
  subjects: readonly Subject[];
  projectId: string;
  onChanged: () => void;
}

function Row({ fact, fresh, showSubject, subjects, projectId, onChanged }: RowProps) {
  const t = useMessages(memoryMessages).learned;
  const about = aboutOf(fact.about);
  // An edit left unsaved when the row went away is taken up where it stood (`./unsavedFact`).
  const [unsaved] = useState(() => unsavedFact(projectId, fact.name));
  const [editing, setEditing] = useState<null | "text" | "about">(unsaved?.field ?? null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  const [text, setText] = useState(unsaved?.text ?? fact.text);
  const [subject, setSubject] = useState(unsaved?.subject ?? about);
  // The fact was rewritten under the edit: said, and saving once it is said writes over it.
  const [problem, setProblem] = useState<string | null>(() => (unsaved && unsaved.version !== fact.version ? t.changedSince : null));
  const [saving, setSaving] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const paragraph = useRef<HTMLParagraphElement>(null);
  const problemId = useId();
  const textId = useId();
  const listId = useId();
  const length = [...text.trim()].length;
  const age = daysOld(fact.at, Date.now());
  // Under the text, in the quiet ink: the subject (under All), who saved it, the day, an age worth saying.
  const meta = (
    [
      ["about", showSubject ? about : ""],
      ["by", fact.by || (fact.at ? "" : t.byHand)],
      ["day", dayOf(fact.at)],
      ["old", age !== null && age >= OLD_DAYS ? t.old(age) : ""],
    ] as const
  ).filter(([, part]) => part);

  // Two lines at rest: "Show all" only where the text runs past them, measured, as the width decides it.
  useLayoutEffect(() => {
    const node = paragraph.current;
    if (!node || expanded || editing) return;
    const measure = () => setClamped(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, [expanded, editing, fact.text]);

  /** The fields as they stand now, kept until saved or given up. */
  const keep = (field: "text" | "about", nextText: string, nextSubject: string) =>
    keepUnsavedFact(projectId, fact.name, { field, text: nextText, subject: nextSubject, version: fact.version });

  const open = (field: "text" | "about") => {
    const nextSubject = field === "about" ? "" : about;
    setText(fact.text);
    setSubject(nextSubject);
    setProblem(null);
    keep(field, fact.text, nextSubject);
    setEditing(field);
  };
  /** Gives the edit up: the keyboard goes back to the pencil that opened it. */
  const close = () => {
    dropUnsavedFact(projectId, fact.name);
    setEditing(null);
    setProblem(null);
    requestAnimationFrame(() => pencil.current?.focus());
  };

  const save = async () => {
    if (length === 0) return setProblem(t.emptyText);
    if (length > MAX_FACT_CHARS) return setProblem(t.tooLong(length, MAX_FACT_CHARS));
    setSaving(true);
    try {
      // The user corrects a fact; who found it and when stay. A subject left blank is no change of subject.
      const written = await memoryWriteFact(projectId, fact.name, { by: fact.by, at: fact.at, about: subject.trim() ? aboutOf(subject) : about, text: text.trim() }, fact.version);
      if (written.status === "conflict") {
        setProblem(t.changedSince);
        onChanged();
        return;
      }
      dropUnsavedFact(projectId, fact.name);
      setEditing(null);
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
      toast.success(t.removed, {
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

  /** A press on the text opens or folds it, unless it ends a selection: the words stay copyable. */
  const pressText = () => {
    if (!clamped && !expanded) return;
    if (window.getSelection()?.toString()) return;
    setExpanded((was) => !was);
  };

  if (editing) {
    return (
      <li data-fact={fact.name} data-editing className="flex flex-col gap-2 px-4 py-3">
        <Textarea
          autoFocus={editing === "text"}
          aria-label={t.textLabel}
          aria-invalid={problem !== null}
          aria-describedby={problem ? problemId : undefined}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(null);
            keep(editing, event.target.value, subject);
          }}
          // The caret after the last word, not before the first.
          onFocus={(event) => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") void save();
          }}
          className="leading-5"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Input
            autoFocus={editing === "about"}
            aria-label={t.aboutLabel}
            placeholder={t.aboutPlaceholder}
            maxLength={MAX_ABOUT_CHARS}
            list={listId}
            value={subject}
            onChange={(event) => {
              setSubject(event.target.value);
              keep(editing, text, event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
              }
              if (event.key === "Enter") void save();
            }}
            className={cn(BAR_FIELD, "w-48")}
          />
          <datalist id={listId}>
            {subjects.map((known) => (
              <option key={known.about} value={known.about} />
            ))}
          </datalist>
          <span data-count className={cn("font-mono text-xs tabular-nums text-dp-text-3", length > MAX_FACT_CHARS && "text-dp-danger")}>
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

  const others = subjects.filter((known) => known.about !== about);
  return (
    <li data-fact={fact.name} data-fresh={fresh || undefined} data-expanded={expanded || undefined} className="group/fact flex items-start gap-3 px-4 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* The fact's own first words lead, in the text's ink; the rest follows in the quieter one. New since the last
            look: heavier, as an unread notification is, with the word for a screen reader. */}
        <p
          ref={paragraph}
          id={textId}
          onClick={pressText}
          className={cn("max-w-[75ch] text-(length:--text-ui) leading-5 text-pretty break-words", expanded ? "whitespace-pre-wrap" : "line-clamp-2")}
        >
          {fresh && <span className="sr-only">{t.fresh}: </span>}
          <FactText text={fact.text} fresh={fresh} />
        </p>
        <p data-meta className="flex flex-wrap items-baseline gap-x-1.5 text-xs leading-4 text-dp-text-3">
          {meta.map(([key, part], index) => (
            <span key={key} className="contents">
              {index > 0 && <span aria-hidden>·</span>}
              <span data-meta-part={key}>{part}</span>
            </span>
          ))}
          {(clamped || expanded) && (
            <>
              {meta.length > 0 && <span aria-hidden>·</span>}
              <button
                type="button"
                data-fact-expand
                aria-expanded={expanded}
                aria-controls={textId}
                onClick={() => setExpanded((was) => !was)}
                className="rounded-sm text-dp-text-2 underline-offset-2 transition-[color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:text-dp-text hover:underline focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
              >
                {expanded ? t.less : t.more}
              </button>
            </>
          )}
        </p>
      </div>
      <span data-fact-actions className={cn("-my-1 flex shrink-0 items-center gap-0.5 text-dp-text-2", REVEAL)}>
        <IconButton ref={pencil} label={t.edit(fact.name)} onClick={() => open("text")}>
          <Pencil />
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={t.move(fact.name)}>
              <FolderInput />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>{t.moveTo}</DropdownMenuLabel>
            {others.map((known) => (
              <DropdownMenuItem key={known.about} data-move-to={known.about} onSelect={() => void moveFacts(projectId, [fact], known.about)}>
                <span className="min-w-0 flex-1 truncate">{known.about}</span>
                <span className="font-mono text-xs tabular-nums text-dp-text-3">{known.count}</span>
              </DropdownMenuItem>
            ))}
            {others.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => open("about")}>{t.newSubject}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton label={t.remove(fact.name)} onClick={() => void remove()}>
          <Trash2 />
        </IconButton>
      </span>
    </li>
  );
}

/** A subject of the rail: its name and how many facts it holds; one the user may rename, which a pencil opens. */
function SubjectRow({ subject, label, count, current, onPick, onRename }: { subject: string; label: string; count: number; current: boolean; onPick: () => void; onRename?: () => void }) {
  const t = useMessages(memoryMessages).learned;
  return (
    <li className="group/subject relative">
      <button
        type="button"
        data-subject={subject}
        aria-current={current || undefined}
        onClick={onPick}
        className={cn(
          "flex h-8 w-full items-center gap-2 px-3 text-left text-(length:--text-ui) text-dp-text transition-[background-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none focus-visible:ring-inset",
          current && "bg-dp-accent-soft hover:bg-dp-accent-soft dp-on-soft",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className={cn("font-mono text-xs tabular-nums text-dp-text-3", onRename && "group-focus-within/subject:invisible group-hover/subject:invisible")}>{count}</span>
      </button>
      {onRename && (
        <span className="absolute inset-y-0 right-1 flex items-center opacity-0 group-focus-within/subject:opacity-100 group-hover/subject:opacity-100 [@media(hover:none)]:opacity-100">
          <IconButton data-subject-rename={subject} label={t.renameLabel(subject)} onClick={onRename} className="size-6">
            <Pencil />
          </IconButton>
        </span>
      )}
    </li>
  );
}

/** A subject's new name, in place of its row: Enter files every fact of it under the name, Escape gives it up. */
function RenameRow({ subject, subjects, onDone }: { subject: Subject; subjects: readonly Subject[]; onDone: (to: string | null) => void }) {
  const t = useMessages(memoryMessages).learned;
  const [name, setName] = useState(subject.about);
  const hintId = useId();
  const target = aboutOf(name);
  const into = name.trim() && target !== subject.about ? subjects.find((known) => known.about === target) : undefined;
  return (
    <li className="px-2 py-1">
      <Input
        autoFocus
        aria-label={t.renameLabel(subject.about)}
        aria-describedby={into ? hintId : undefined}
        maxLength={MAX_ABOUT_CHARS}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => onDone(null)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onDone(name.trim() && target !== subject.about ? target : null);
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onDone(null);
          }
        }}
        className={cn(BAR_FIELD, "w-full")}
      />
      {into && (
        <p id={hintId} className="px-1 pt-1 text-xs text-dp-text-2">
          {t.mergeInto(into.about, into.count)}
        </p>
      )}
    </li>
  );
}

function Section({ kind, facts, children }: { kind: "launch" | "onRequest"; facts: number; children: ReactNode }) {
  const t = useMessages(memoryMessages).learned[kind];
  const titleId = useId();
  return (
    <section data-launch-section={kind} aria-labelledby={titleId} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id={titleId} className={GROUP_HEADING}>
          {t.title}
          <span className="ml-2 font-mono text-xs font-normal tabular-nums text-dp-text-3">{facts}</span>
        </h3>
        <p className="text-xs text-dp-text-3">{t.rule}</p>
      </div>
      <ul className="divide-y divide-dp-line rounded-lg border border-dp-line">{children}</ul>
    </section>
  );
}

/**
 * What agents learned in this project (docs/design/memory-panel.md): a rail of subjects, the fullest first, that
 * filters; the facts in two parts, those a new session reads at launch and those agents read on request, the newest
 * or the oldest first; each fact a compact row led by its own first words. The user corrects a fact in place, moves it
 * to another subject, deletes it with an Undo, and renames or merges a subject; agents add facts with `remember`, and
 * the list reads again when one does.
 */
export function LearnedView({ projectId }: { projectId: string }) {
  const t = useMessages(memoryMessages).learned;
  const revision = useMemoryUi((s) => s.revision);
  const [list, setList] = useState<FactList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [order, setOrder] = useState<FactOrder>("newest");
  const [renaming, setRenaming] = useState<string | null>(null);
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
    memoryChanged(projectId);
  }, [projectId]);

  const facts = useMemo(() => list?.facts ?? [], [list]);
  // From the list as the backend sorts it, never from what the search or the order show.
  const launch = useMemo(() => launchNames(facts), [facts]);
  const subjects = useMemo(() => subjectsOf(facts), [facts]);
  const found = useMemo(() => searchFacts(facts, query), [facts, query]);
  const foundIn = useMemo(() => new Map(subjectsOf(found).map((subject) => [subject.about, subject.count])), [found]);
  // A subject renamed or emptied away leaves the rail on All.
  const current = picked !== null && subjects.some((subject) => subject.about === picked) ? picked : null;
  const shown = useMemo(() => orderFacts(current === null ? found : found.filter((fact) => aboutOf(fact.about) === current), order), [found, current, order]);
  const atLaunch = shown.filter((fact) => launch.has(fact.name));
  const onRequest = shown.filter((fact) => !launch.has(fact.name));

  const rename = (from: Subject, to: string | null) => {
    setRenaming(null);
    if (to === null) return;
    void moveFacts(
      projectId,
      facts.filter((fact) => aboutOf(fact.about) === from.about),
      to,
    ).then((moved) => {
      if (moved > 0 && current === from.about) setPicked(to);
    });
  };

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

  const row = (fact: Fact) => (
    <Row key={`${fact.name}:${fact.version}`} fact={fact} fresh={seen !== null && fact.at > seen} showSubject={current === null} subjects={subjects} projectId={projectId} onChanged={changed} />
  );

  return (
    <div data-memory-learned className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {/* The view's own bar, as the notes' is: the search, what the list holds, its order. */}
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <Input aria-label={t.searchLabel} placeholder={t.searchPlaceholder(facts.length)} value={query} onChange={(event) => setQuery(event.target.value)} className={cn(BAR_FIELD, "w-59 min-w-0 shrink @3xl:mr-4")} />
        {/* Where the rail does not fit, the subjects are a picker. */}
        <Select value={current ?? ALL} onValueChange={(value) => setPicked(value === ALL ? null : value)}>
          <SelectTrigger size="sm" aria-label={t.subjectLabel} className="max-w-40 @3xl:hidden">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t.all}</SelectItem>
            {subjects.map((subject) => (
              <SelectItem key={subject.about} value={subject.about}>
                {subject.about}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span data-shown className="hidden shrink-0 text-xs text-dp-text-3 @lg:inline">
          <Figures text={t.shown(shown.length)} />
        </span>
        <ToggleGroup
          data-sort
          type="single"
          aria-label={t.sortLabel}
          value={order}
          // One order is always on: pressing it again keeps it.
          onValueChange={(value) => value && setOrder(value as FactOrder)}
          spacing={0.5}
          className="ml-auto shrink-0"
        >
          <ToggleGroupItem value="newest" variant="choice" size="sm" className="px-2">
            {t.newest}
          </ToggleGroupItem>
          <ToggleGroupItem value="oldest" variant="choice" size="sm" className="px-2">
            {t.oldest}
          </ToggleGroupItem>
        </ToggleGroup>
        <IconButton label={t.refresh} onClick={() => void refresh()}>
          <ICONS.refresh />
        </IconButton>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav data-subjects aria-label={t.subjectsLabel} className="hidden w-65 shrink-0 flex-col border-r border-dp-line @3xl:flex">
          <ul className="min-h-0 flex-1 overflow-y-auto py-1">
            <SubjectRow subject="" label={t.all} count={found.length} current={current === null} onPick={() => setPicked(null)} />
            {subjects.map((subject) =>
              renaming === subject.about ? (
                <RenameRow key={subject.about} subject={subject} subjects={subjects} onDone={(to) => rename(subject, to)} />
              ) : (
                <SubjectRow
                  key={subject.about}
                  subject={subject.about}
                  label={subject.about}
                  count={foundIn.get(subject.about) ?? 0}
                  current={current === subject.about}
                  onPick={() => setPicked(subject.about)}
                  onRename={() => setRenaming(subject.about)}
                />
              ),
            )}
          </ul>
          <p data-total className="shrink-0 border-t border-dp-line px-3 py-2 text-xs text-dp-text-3">
            <Figures text={t.total(facts.length, MAX_FACTS)} />
          </p>
        </nav>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="flex max-w-4xl flex-col gap-6 px-6 py-5">
            {failed !== null && <InlineProblem place="row" role="status" title={t.readFailed} next={t.readNext} error={failed} />}
            {shown.length === 0 ? (
              <EmptyState place="list">{t.noResult}</EmptyState>
            ) : (
              <>
                {atLaunch.length > 0 && (
                  <Section kind="launch" facts={atLaunch.length}>
                    {atLaunch.map(row)}
                  </Section>
                )}
                {onRequest.length > 0 && (
                  <Section kind="onRequest" facts={onRequest.length}>
                    {onRequest.map(row)}
                  </Section>
                )}
              </>
            )}
            <p className="text-xs text-dp-text-3">
              {t.where}
              {list.skipped > 0 && ` · ${t.skipped(list.skipped)}`}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
