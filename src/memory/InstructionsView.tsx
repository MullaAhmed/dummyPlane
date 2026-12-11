import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Textarea } from "@/components/ui/textarea";
import { useMessages } from "@/i18n";
import { logError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { GROUP_HEADING } from "@/settings/parts";
import { errorText } from "@/studio/parts";
import { globalInstructions, LAUNCH_INSTRUCTIONS_CHARS, memoryInstructions, memoryWriteInstructions, saveGlobalInstructions } from "./ipc";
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

function Scope({ io, words, saveNext, onLength }: { io: ScopeIo; words: { title: string; where: string; label: string; placeholder: string }; saveNext: string; onLength: (length: number) => void }) {
  const t = useMessages(memoryMessages).instructions;
  const { draft, dirty, wrote, saving, problem, edit, save, load } = useScope(io);
  const whereId = useId();
  const length = draft === null ? 0 : [...draft.trim()].length;
  useEffect(() => onLength(length), [length, onLength]);

  return (
    <section data-scope className="flex min-h-72 min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={GROUP_HEADING}>{words.title}</h3>
        {/* Said, not shown by a colour: where the text stands against the disk. */}
        <span data-save-state role="status" className="shrink-0 text-xs text-dp-text-3">
          {draft === null ? "" : saving ? t.saving : dirty ? t.unsaved : wrote ? t.saved : ""}
        </span>
      </div>
      {draft === null && !problem ? (
        <EmptyState grace>{t.reading}</EmptyState>
      ) : problem?.kind === "read" ? (
        <InlineProblem title={t.readFailed} next={t.readNext} error={problem.detail} />
      ) : (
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
          // The field fills its column: instructions are read whole, not through a slot.
          className="field-sizing-fixed min-h-0 flex-1 resize-none leading-6"
        />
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
      <p id={whereId} className="text-xs text-dp-text-3">
        {words.where}
      </p>
    </section>
  );
}

/**
 * The user's standing instructions (docs/design/memory-panel.md): this project's, a file of the repo, and every
 * project's, a setting of dummyPlane's, side by side where the tab has room. Only the user writes them: no agent tool
 * does. A line says how much of the two a new session reads when it starts.
 */
export function InstructionsView({ projectId }: { projectId: string }) {
  const t = useMessages(memoryMessages).instructions;
  const [lengths, setLengths] = useState({ project: 0, global: 0 });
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
    <div data-memory-instructions className="@container flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 p-6">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <p className="max-w-[65ch] text-(length:--text-ui) leading-5 text-pretty text-dp-text-2">{t.intro}</p>
          <p data-budget data-over={used > LAUNCH_INSTRUCTIONS_CHARS || undefined} className={cn("text-xs tabular-nums text-dp-text-3", used > LAUNCH_INSTRUCTIONS_CHARS && "max-w-[65ch] text-dp-text")}>
            {used > LAUNCH_INSTRUCTIONS_CHARS ? t.over(used, LAUNCH_INSTRUCTIONS_CHARS) : t.budget(used, LAUNCH_INSTRUCTIONS_CHARS)}
          </p>
        </div>
        <div className="grid min-h-0 flex-1 gap-6 @3xl:grid-cols-2">
          <Scope io={project} words={t.project} saveNext={t.saveNext} onLength={projectLength} />
          <Scope io={global} words={t.global} saveNext={t.globalSaveNext} onLength={globalLength} />
        </div>
      </div>
    </div>
  );
}
