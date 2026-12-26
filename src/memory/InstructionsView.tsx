import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { PanelTabs, PanelTabsContent, PanelTabsList, PanelTabsTrigger } from "@/components/PanelTabs";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { NoteReader } from "@/notes/NoteReader";
import { GROUP_HEADING } from "@/settings/parts";
import { errorText } from "@/studio/parts";
import { launchReads } from "./facts";
import { globalInstructions, LAUNCH_INSTRUCTIONS_CHARS, memoryInstructions, memoryWriteInstructions, saveGlobalInstructions } from "./ipc";
import { memoryStore } from "./memoryStore";
import { memoryMessages } from "./messages";

/** A pause in the typing this long saves, so that a window closed on a field still in focus loses nothing. */
const SAVE_AFTER_MS = 1200;

/** Where a scope's text is kept. `version`: what the disk held when it was read, null when it held nothing or keeps none. */
interface ScopeIo {
  read: () => Promise<{ text: string; version: string | null }>;
  /** Saved, with the new version; or `conflict`: the disk changed since `expected`, nothing was written. */
  write: (text: string, expected: string | null) => Promise<{ status: "saved"; version: string | null } | { status: "conflict" }>;
}

type Problem = { kind: "read" | "save"; detail: string } | { kind: "conflict" };

/**
 * One scope's instructions as its field edits them: read once, saved when the field is left, after a pause in the
 * typing and when the view goes, and never over what changed on the disk meanwhile (the user picks which text stays).
 */
function useScope(io: ScopeIo) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** What the disk holds, as far as this field knows. */
  const kept = useRef<{ text: string; version: string | null }>({ text: "", version: null });
  const latest = useRef("");
  const busy = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [dirty, setDirty] = useState(false);
  /** A save went through in this visit: only then does the field say "Saved". */
  const [wrote, setWrote] = useState(false);

  const load = useCallback(async () => {
    try {
      const read = await io.read();
      kept.current = read;
      latest.current = read.text;
      setDraft(read.text);
      setDirty(false);
      setProblem(null);
    } catch (failure) {
      logError("memory instructions read", failure);
      setProblem({ kind: "read", detail: errorText(failure) });
    }
  }, [io]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Writes what the field holds; `over`: on top of whatever the disk holds now (the user chose their text). */
  const save = useCallback(
    async (over = false) => {
      clearTimeout(timer.current);
      // One write at a time: the next one starts from the version the last one made.
      await busy.current;
      const text = latest.current;
      if (!over && text === kept.current.text) return;
      setSaving(true);
      const work = (async () => {
        try {
          const expected = over ? (await io.read()).version : kept.current.version;
          const written = await io.write(text, expected);
          if (written.status === "conflict") return setProblem({ kind: "conflict" });
          kept.current = { text, version: written.version };
          setWrote(true);
          setDirty(latest.current !== text);
          setProblem(null);
        } catch (failure) {
          logError("memory instructions save", failure);
          setProblem({ kind: "save", detail: errorText(failure) });
        }
      })();
      busy.current = work;
      await work;
      busy.current = null;
      setSaving(false);
    },
    [io],
  );

  // Written elsewhere (a browser of the person's): read again when nothing was typed here, else both texts stay and they choose.
  useEffect(
    () =>
      memoryStore.subscribe((now, before) => {
        if (now.revision === before.revision) return;
        void (async () => {
          await busy.current;
          const read = await io.read().catch(() => null);
          if (!read || read.version === kept.current.version) return;
          if (latest.current === kept.current.text) await load();
          else {
            clearTimeout(timer.current);
            setProblem({ kind: "conflict" });
          }
        })();
      }),
    [io, load],
  );

  const edit = (text: string) => {
    latest.current = text;
    setDraft(text);
    setDirty(text !== kept.current.text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_AFTER_MS);
  };

  // The view goes (another view, another tab): what was typed is saved, not asked about.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (latest.current !== kept.current.text) void io.write(latest.current, kept.current.version).catch((failure: unknown) => logError("memory instructions save", failure));
    },
    [io],
  );

  return { draft, dirty, wrote, saving, problem, edit, save, load };
}

type Mode = "edit" | "preview";

/** Under a field: how much of its own text a launch reads, in words. */
function budgetLine(t: { whole: (n: number) => string; cut: (n: number, read: number) => string; left: (n: number) => string; empty: string }, length: number, read: number) {
  if (length === 0) return t.empty;
  if (read >= length) return t.whole(length);
  return read > 0 ? t.cut(length, read) : t.left(length);
}

interface ScopeProps {
  id: "project" | "global";
  io: ScopeIo;
  words: { title: string; where: string; label: string; placeholder: string };
  saveNext: string;
  /** How many of its characters a launch reads. */
  read: number;
  onLength: (length: number) => void;
}

/**
 * One scope: its heading and save state, Edit or Preview, the field or the text as Markdown, and under it how much of
 * it a launch reads. The scope's text and its saves live above the toggle: switching never loses a word, and leaving
 * the field for the preview saves it.
 */
function Scope({ id, io, words, saveNext, read, onLength }: ScopeProps) {
  const t = useMessages(memoryMessages).instructions;
  const { draft, dirty, wrote, saving, problem, edit, save, load } = useScope(io);
  const whereId = useId();
  const titleId = useId();
  const length = draft === null ? 0 : [...draft.trim()].length;
  useEffect(() => onLength(length), [length, onLength]);
  // Written instructions open to be read, empty ones to be written, as they were when read: typing never flips it.
  const [chosen, setChosen] = useState<Mode | null>(null);
  if (chosen === null && draft !== null) setChosen(draft.trim() ? "preview" : "edit");
  const mode: Mode = chosen ?? "edit";
  const ready = draft !== null && problem?.kind !== "read";

  return (
    <PanelTabs value={mode} onValueChange={(next) => setChosen(next as Mode)} data-scope={id} aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={titleId} className={GROUP_HEADING}>
          {words.title}
        </h3>
        {/* Said, not shown by a colour: where the text stands against the disk. */}
        <span data-save-state role="status" className="text-xs text-dp-text-3">
          {draft === null ? "" : saving ? t.saving : dirty ? t.unsaved : wrote ? t.saved : ""}
        </span>
        {ready && (
          <PanelTabsList aria-label={t.modesLabel(words.title)} className="ml-auto">
            <PanelTabsTrigger value="edit">{t.edit}</PanelTabsTrigger>
            <PanelTabsTrigger value="preview">{t.preview}</PanelTabsTrigger>
          </PanelTabsList>
        )}
      </div>
      <p id={whereId} className="text-xs text-dp-text-3">
        {words.where}
      </p>
      {draft === null && !problem ? (
        <EmptyState place="list" grace>
          {t.reading}
        </EmptyState>
      ) : problem?.kind === "read" ? (
        <InlineProblem title={t.readFailed} next={t.readNext} error={problem.detail} />
      ) : (
        <>
          <PanelTabsContent value="edit" tabIndex={-1}>
            <Textarea
              aria-label={words.label}
              aria-describedby={whereId}
              placeholder={words.placeholder}
              value={draft ?? ""}
              spellCheck={false}
              onChange={(event) => edit(event.target.value)}
              onBlur={() => void save()}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault();
                  void save();
                }
              }}
              // As tall as its text, from eight lines: the page scrolls, the field never hides a line.
              className="min-h-40 resize-none leading-6"
            />
          </PanelTabsContent>
          <PanelTabsContent value="preview" tabIndex={-1}>
            <div data-preview className="min-h-40 rounded-md border border-dp-line px-3 py-2">
              {draft?.trim() ? <NoteReader inset text={draft} notes={[]} onOpen={() => undefined} onCreate={() => undefined} /> : <EmptyState place="list">{t.emptyPreview}</EmptyState>}
            </div>
          </PanelTabsContent>
        </>
      )}
      {problem?.kind === "conflict" && (
        <InlineProblem
          place="row"
          tone="warning"
          role="status"
          title={t.changedOnDisk}
          next={t.changedNext}
          action={[
            { label: t.loadDisk, onClick: () => void load() },
            { label: t.keepMine, onClick: () => void save(true) },
          ]}
        />
      )}
      {problem?.kind === "save" && <InlineProblem place="row" role="status" title={t.saveFailed} next={saveNext} error={problem.detail} action={{ label: t.save, onClick: () => void save() }} />}
      {ready && length > 0 && (
        <p data-budget data-cut={read < length || undefined} className={cn("text-xs text-dp-text-3", read < length && "text-dp-text")}>
          <Figures text={budgetLine(t, length, read)} />
        </p>
      )}
    </PanelTabs>
  );
}

/**
 * The user's standing instructions (docs/design/memory-panel.md): this project's, a file of the repo, then every
 * project's, a setting of dummyPlane's, one over the other in a reading column. Only the user writes them: no agent
 * tool does. The line over them counts what a new session reads of the two at launch; the line under each field says
 * how much of that field it reads, since every project's are read first and can leave this project's out.
 */
export function InstructionsView({ projectId }: { projectId: string }) {
  const t = useMessages(memoryMessages).instructions;
  const [lengths, setLengths] = useState({ project: 0, global: 0 });
  const reads = launchReads(lengths.global, lengths.project);
  const used = lengths.project + lengths.global;

  const project = useMemo<ScopeIo>(
    () => ({
      read: async () => {
        const opened = await memoryInstructions(projectId);
        return opened ?? { text: "", version: null };
      },
      write: async (text, expected) => {
        const written = await memoryWriteInstructions(projectId, text, expected);
        return written.status === "saved" ? written : { status: "conflict" };
      },
    }),
    [projectId],
  );
  const global = useMemo<ScopeIo>(
    () => ({
      read: async () => ({ text: await globalInstructions(), version: null }),
      write: async (text) => {
        await saveGlobalInstructions(text);
        return { status: "saved", version: null };
      },
    }),
    [],
  );
  const projectLength = useCallback((length: number) => setLengths((s) => (s.project === length ? s : { ...s, project: length })), []);
  const globalLength = useCallback((length: number) => setLengths((s) => (s.global === length ? s : { ...s, global: length })), []);

  return (
    <div data-memory-instructions className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 py-5">
        <div className="flex flex-col gap-1">
          <p className="max-w-[65ch] text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.intro}</p>
          <p data-launch-total data-over={used > LAUNCH_INSTRUCTIONS_CHARS || undefined} className={cn("text-xs text-dp-text-3", used > LAUNCH_INSTRUCTIONS_CHARS && "text-dp-text")}>
            <Figures text={t.budget(Math.min(used, LAUNCH_INSTRUCTIONS_CHARS), LAUNCH_INSTRUCTIONS_CHARS)} />
          </p>
        </div>
        <Scope id="project" io={project} words={t.project} saveNext={t.saveNext} read={reads.project} onLength={projectLength} />
        <Scope id="global" io={global} words={t.global} saveNext={t.globalSaveNext} read={reads.global} onLength={globalLength} />
      </div>
    </div>
  );
}
