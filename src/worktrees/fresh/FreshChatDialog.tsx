import { useEffect, useId, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useStore } from "zustand";
import { InlineProblem } from "@/components/InlineProblem";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorText } from "@/lib/format";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { useActiveFolder } from "@/store/workspaceFolder";
import { baseBranchFor, type BranchRef } from "../baseBranch";
import { branchFor } from "../branchNames";
import { worktreeBranches, worktreeProjectFile } from "../ipc";
import { resolveSettings, worktreeSettingsStore, type WorktreeOverrides } from "../projectSettings";
import { freshStore, hideFresh, makeFresh, openIn, type FreshState } from "./freshChat";
import { freshMessages as t } from "./messages";

/** The window of a new chat in a worktree: the question, then how far it is, then what is left to decide. One for the app. */
export function FreshChatDialog() {
  const state = useStore(freshStore, (s) => (s.shown ? s.state : null));
  if (!state) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && hideFresh()}>
      <DialogContent showCloseButton={false} data-fresh-chat={state.step} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.body}</DialogDescription>
        </DialogHeader>
        {state.step === "asked" || state.step === "failed" ? <Ask state={state} /> : state.step === "left" ? <Left state={state} /> : <UnderWay step={state.step} />}
      </DialogContent>
    </Dialog>
  );
}

interface Read {
  branches: BranchRef[];
  file: WorktreeOverrides;
  error: string | null;
}

/** The branches to start from and the project's own settings, read as the window opens. */
function useRepository(folder: string): Read | null {
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    let over = false;
    // A project's file that does not read takes nothing from the person here: Settings says it.
    void Promise.all([
      worktreeBranches(folder).then(
        (branches) => ({ branches, error: null }),
        (error: unknown) => ({ branches: [], error: errorText(error) }),
      ),
      worktreeProjectFile(folder).catch(() => ({})),
    ]).then(([{ branches, error }, file]) => !over && setRead({ branches, file, error }));
    return () => void (over = true);
  }, [folder]);
  return read;
}

function Ask({ state }: { state: Extract<FreshState, { step: "asked" | "failed" }> }) {
  const { folder } = useActiveFolder();
  const read = useRepository(folder);
  const stored = useStore(worktreeSettingsStore, (s) => s.stored);
  const { baseBranch, branchPrefix } = resolveSettings(stored, folder, read?.file).settings;
  const [words, setWords] = useState(state.step === "failed" ? state.words : "");
  const [picked, setPicked] = useState<string | null>(null);
  const aboutId = useId();
  const fromId = useId();
  const branches = read?.branches ?? [];
  const base = picked ?? baseBranchFor(baseBranch, branches);
  const about = words.trim();
  const branch = about ? branchFor(about, { existing: branches.map(({ name }) => name), prefix: branchPrefix }) : "";
  const ready = read !== null && read.error === null && about !== "";
  const names = branches.map(({ name }) => name);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void makeFresh({ words: about, branch, base });
      }}
    >
      {state.step === "failed" && <InlineProblem place="row" title={t.failed} error={state.error} />}
      {read?.error && <InlineProblem place="row" title={t.branchesFailed} error={read.error} />}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={aboutId}>{t.about}</Label>
        <Input id={aboutId} autoFocus value={words} maxLength={120} placeholder={t.example} aria-describedby={`${aboutId}-branch`} onChange={(event) => setWords(event.target.value)} />
        <p id={`${aboutId}-branch`} className="min-h-5 text-xs leading-5 text-dp-text-2">
          {branch ? (
            <>
              {t.branch} <span className="font-mono break-all text-dp-text">{branch}</span>
            </>
          ) : (
            t.aboutHint
          )}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor={fromId}>{t.from}</Label>
        <Select value={base} onValueChange={setPicked} disabled={read === null}>
          <SelectTrigger id={fromId} className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(names.includes(base) ? names : [base, ...names]).map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DialogFooter>
        <QuietButton onClick={hideFresh}>{t.cancel}</QuietButton>
        <AccentButton type="submit" size="lg" disabled={!ready}>
          {t.make}
        </AccentButton>
      </DialogFooter>
    </form>
  );
}

function UnderWay({ step }: { step: keyof typeof t.stages }) {
  return (
    <>
      <div role="status" className="flex items-start gap-2 text-(length:--text-ui) leading-5">
        <Loader2 aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-text-2 motion-safe:animate-spin" />
        <div>
          <p className="text-dp-text">{t.stages[step]}</p>
          {step === "running" && <p className="text-dp-text-2">{t.runningHint}</p>}
        </div>
      </div>
      <DialogFooter>
        <QuietButton onClick={hideFresh}>{t.hide}</QuietButton>
      </DialogFooter>
    </>
  );
}

/** The worktree stands, but the project's commands did not all run: the chat can work there all the same. */
function Left({ state }: { state: Extract<FreshState, { step: "left" }> }) {
  const { left, branch } = state;
  return (
    <>
      <div role="status" className="flex min-w-0 flex-col gap-2 text-(length:--text-ui) leading-5 text-dp-text-2">
        <p className="text-dp-text">{t.stands(branch)}</p>
        <p>{t.setup[left.why]}</p>
        {left.command && <Code>{left.command}</Code>}
        {left.output && <Code quiet>{left.output}</Code>}
      </div>
      <DialogFooter>
        <QuietButton onClick={hideFresh}>{t.leave}</QuietButton>
        <AccentButton size="lg" autoFocus onClick={() => void openIn(state)}>
          {t.openAnyway}
        </AccentButton>
      </DialogFooter>
    </>
  );
}

/** Text to be read whole: a command, what it printed. It scrolls, and is never cut. */
export function Code({ children, quiet = false }: { children: ReactNode; quiet?: boolean }) {
  return (
    <code
      tabIndex={0}
      className={`block max-h-40 shrink-0 overflow-y-auto rounded-md border border-dp-line bg-dp-field px-2.5 py-2 font-mono text-xs leading-5 break-words whitespace-pre-wrap outline-none select-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 ${quiet ? "text-dp-text-2" : "text-dp-text"}`}
    >
      {children}
    </code>
  );
}
