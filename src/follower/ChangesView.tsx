import { useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { InlineProblem } from "@/components/InlineProblem";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { BranchMenu, DiscardDialog, failed, MIXED, PushButton, ROW_CHECK } from "@/git/parts";
import { gitMessages } from "@/git/messages";
import type { GitDoing, GitProblem } from "@/git/problems";
import { useMessages } from "@/i18n";
import { repoState, type RepoState } from "@/ipc/repo";
import { reviewChanges, reviewDefaultBase, reviewFileDiff, type ChangedFile } from "@/ipc/review";
import { cn } from "@/lib/utils";
import { DiffRow, FILE_STATUS, MAX_LINES } from "@/review/DiffRow";
import { parseDiff } from "@/review/diff";
import { reviewMessages } from "@/review/messages";
import { AccentButton, IconButton } from "@/shell/buttons";
import { GreyedHint } from "@/shell/GreyedHint";
import { baseName } from "@/studio/tree";
import { commit, discard, NotChanged, push, switchTo } from "./changes";
import { AskFirst } from "./Editor";
import { followerMessages } from "./messages";
import { ListRow, Page, PaneHead, PaneNote } from "./Page";
import { useRead } from "./useRead";

const EVERY_MS = 10_000;

/** What `repo_state` answers a browser: `above`, a repository larger than the project is changed at the PC. */
type BrowserState = RepoState & { above?: boolean };

/** The repository's refusal in the git window's words; or that the PC did not answer, which is no refusal. */
function problemOf(doing: GitDoing, error: unknown): GitProblem {
  if (error instanceof NotChanged && error.kind === "unanswered") return { title: followerMessages.edit.unanswered, next: "", line: "", terminal: false };
  return failed(doing, error);
}

/** What changed in the project's folder: not committed yet, where it is committed, pushed and discarded, or since its branch left the default one. */
export function ChangesView({ projectId, folder, atWork = 0 }: { projectId: string; folder: string; /** How many of the project's agents work now. */ atWork?: number }) {
  const t = followerMessages.changes;
  const [whole, setWhole] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const base = useRead(`base:${folder}`, () => reviewDefaultBase(folder));
  const against = whole && base.state === "ready" ? base.value : null;
  const repo = useRead(`repo:${folder}`, () => repoState(folder) as Promise<BrowserState>, EVERY_MS);
  const since = useRead(against === null ? null : `changes:${folder}:${against}`, () => reviewChanges(folder, against), EVERY_MS);
  const changes = against === null ? repo : since;
  const files = changes.state === "ready" ? changes.value.files : [];
  const file = files.find((one) => one.path === path);
  // A canvas may work in a folder of its own, outside its project: the PC reads that to nobody else, which is no failure.
  if (changes.state === "error" && (changes.error as { kind?: unknown } | null)?.kind === "outside") return <Page listLabel={followerMessages.pages.changes} list={null}><PaneNote>{t.onPc}</PaneNote></Page>;
  return (
    <Page
      listLabel={followerMessages.pages.changes}
      list={
        <>
          {base.state === "ready" && base.value && (
            <div role="group" aria-label={t.against(base.value)} className="flex shrink-0 gap-1 p-2">
              {[false, true].map((one) => (
                <button
                  key={String(one)}
                  type="button"
                  aria-pressed={whole === one}
                  onClick={() => setWhole(one)}
                  className={cn("h-7 min-w-0 flex-1 truncate rounded-md px-2 text-xs outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70", whole === one ? "bg-dp-pill-on text-dp-text" : "text-dp-text-2")}
                >
                  {one ? t.branch : t.working}
                </button>
              ))}
            </div>
          )}
          {changes.state === "loading" && <p className="p-4 text-(length:--text-ui) text-dp-text-2">{followerMessages.loading}</p>}
          {changes.state === "error" && <InlineProblem place="list" title={t.failed} error={changes.error} action={{ label: followerMessages.states.retry, onClick: changes.again }} />}
          {against === null && repo.state === "ready" ? (
            <Working projectId={projectId} folder={folder} atWork={atWork} repo={repo.value} path={path} onPick={setPath} again={repo.again} />
          ) : (
            changes.state === "ready" && (
              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
                {files.length === 0 && <p className="p-2 text-(length:--text-ui) text-dp-text-2">{t.none}</p>}
                {files.map((one) => (
                  <FileRow key={one.path} file={one} on={one.path === path} onPick={setPath} />
                ))}
              </div>
            )
          )}
          {files.length > 0 && <p className="shrink-0 border-t border-dp-line px-4 py-2 text-xs text-dp-text-2">{t.count(files.length)}</p>}
        </>
      }
    >
      {file ? <Diff key={`${file.path}:${against ?? ""}`} folder={folder} file={file} base={against} /> : <PaneNote>{t.pick}</PaneNote>}
    </Page>
  );
}

const FileRow = ({ file, on, onPick }: { file: ChangedFile; on: boolean; onPick: (path: string) => void }) => (
  <ListRow on={on} title={file.path} onClick={() => onPick(file.path)}>
    <span className={cn("w-3 shrink-0 font-mono text-xs", FILE_STATUS[file.status].tone)}>{FILE_STATUS[file.status].letter}</span>
    <span className="max-w-[60%] shrink-0 truncate">{baseName(file.path)}</span>
    <span className="min-w-0 truncate text-xs text-dp-text-3">{file.path.slice(0, -baseName(file.path).length - 1)}</span>
    <Counts file={file} />
  </ListRow>
);

/** What is not committed yet, with the git window's buttons: each acts on what is shown here, and is refused when that moved. */
function Working({ projectId, folder, atWork, repo, path, onPick, again }: { projectId: string; folder: string; atWork: number; repo: BrowserState; path: string | null; onPick: (path: string) => void; again: () => Promise<void> }) {
  const t = followerMessages.changes;
  const words = useMessages(gitMessages);
  // What is left out, not what is in: a new file arrives checked.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const [going, setGoing] = useState<GitDoing["what"] | null>(null);
  const [asking, setAsking] = useState<{ file: ChangedFile; stamp: string } | null>(null);
  const [toBranch, setToBranch] = useState<string | null>(null);
  const [problem, setProblem] = useState<GitProblem | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const { files } = repo;
  const chosen = files.filter((file) => !left.has(file.path));

  const run = async (doing: GitDoing, work: () => Promise<string | void>) => {
    setGoing(doing.what);
    setProblem(null);
    setSaid(null);
    let done: string | null = null;
    try {
      done = (await work()) ?? null;
    } catch (error) {
      setProblem(problemOf(doing, error));
    }
    // The next press goes with what the repository is now: a push made from before the commit would be refused.
    await again();
    setSaid(done);
    setGoing(null);
  };
  const toggle = (file: ChangedFile) =>
    setLeft((was) => {
      const next = new Set(was);
      if (!next.delete(file.path)) next.add(file.path);
      return next;
    });

  const list = (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
      {files.length === 0 && <p className="p-2 text-(length:--text-ui) text-dp-text-2">{words.changes.clean}</p>}
      {files.map((file) => (
        <div key={file.path} className="group flex items-center gap-1.5 pl-2">
          {!repo.above && <Checkbox aria-label={words.changes.include(file.path)} checked={!left.has(file.path)} onCheckedChange={() => toggle(file)} className={ROW_CHECK} />}
          <div className="min-w-0 flex-1">
            <FileRow file={file} on={file.path === path} onPick={onPick} />
          </div>
          {!repo.above && (
            <IconButton label={words.changes.discard(file.path)} disabled={going !== null} onClick={() => setAsking({ file, stamp: repo.stamps[file.path] ?? "" })}>
              <Undo2 />
            </IconButton>
          )}
        </div>
      ))}
    </div>
  );
  if (repo.above)
    return (
      <>
        <p className="shrink-0 px-4 py-2 text-xs text-dp-text-2">{t.above}</p>
        {list}
      </>
    );
  const target = repo.pushTo;
  const goTo = (branch: string) =>
    run({ what: "switch", branch }, async () => {
      await switchTo(projectId, branch);
      return words.branch.switched(branch);
    });
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-dp-line px-3 py-2">
        <BranchMenu
          path={folder}
          branch={repo.branch}
          onFailure={setProblem}
          switchTo={async (branch) => (atWork > 0 ? setToBranch(branch) : goTo(branch))}
        />
        <span className="ml-auto min-w-0 shrink-0">
          <PushButton
            repo={repo}
            pushing={going === "push"}
            quiet={problem?.pullFirst === true}
            onPush={() =>
              target &&
              going === null &&
              void run({ what: "push", target }, async () => {
                await push(projectId, repo, target);
                return words.push.done(target);
              })
            }
          />
        </span>
      </div>
      {target && repo.ahead > 0 && <p className="shrink-0 px-4 pt-2 text-xs text-dp-text-2">{t.pushGoes}</p>}
      {problem && <InlineProblem place="band" title={problem.title} next={problem.next} error={problem.line} />}
      {said && (
        <p role="status" className="shrink-0 px-4 py-2 text-xs text-dp-text-2">
          {said}
        </p>
      )}
      {files.length > 0 && (
        <label className="flex h-8 shrink-0 items-center gap-2 px-4 text-xs text-dp-text-2">
          <Checkbox
            aria-label={words.changes.includeAll}
            checked={chosen.length === files.length ? true : chosen.length === 0 ? false : "indeterminate"}
            onCheckedChange={() => setLeft(chosen.length === 0 ? new Set() : new Set(files.map((file) => file.path)))}
            className={cn(ROW_CHECK, MIXED)}
          />
          {words.changes.includeAll}
        </label>
      )}
      {list}
      {files.length > 0 && (
        <div className="grid shrink-0 gap-2 border-t border-dp-line p-2">
          <Textarea aria-label={words.changes.messageLabel} placeholder={words.changes.messagePlaceholder} value={message} rows={3} onChange={(event) => setMessage(event.target.value)} className="min-h-0 resize-none rounded-md px-2 py-1.5 text-xs field-sizing-fixed md:text-xs" />
          <p className="px-1 text-xs text-dp-text-2">{t.commitRuns}</p>
          <GreyedHint label={going !== null ? null : chosen.length === 0 ? words.changes.needFile : !message.trim() ? words.changes.needMessage : null} side="top" className="cursor-not-allowed [&>button]:w-full">
            <AccentButton
              disabled={going !== null || chosen.length === 0 || !message.trim()}
              className="w-full"
              onClick={() =>
                void run({ what: "commit" }, async () => {
                  const hash = await commit(projectId, repo, chosen, message.trim());
                  setMessage("");
                  return words.changes.committed(hash);
                })
              }
            >
              {going === "commit" ? words.changes.committing : words.changes.commit(chosen.length)}
            </AccentButton>
          </GreyedHint>
        </div>
      )}
      {toBranch !== null && (
        <AskFirst
          title={t.switchTo(toBranch)}
          body={t.switchUnder(atWork)}
          yes={t.switchYes}
          onNo={() => setToBranch(null)}
          onYes={() => {
            setToBranch(null);
            void goTo(toBranch);
          }}
        />
      )}
      {/* The change the question was asked about: one that moved meanwhile is refused by its stamp. */}
      <DiscardDialog
        file={asking?.file ?? null}
        onCancel={() => setAsking(null)}
        onConfirm={(file) => {
          const { stamp } = asking!;
          setAsking(null);
          void run({ what: "discard", path: file.path }, async () => void (await discard(projectId, file, stamp)));
        }}
      />
    </>
  );
}

function Counts({ file }: { file: ChangedFile }) {
  if (file.added === null && file.removed === null) return null;
  return (
    <span className="ml-auto shrink-0 pl-2 font-mono text-xs tabular-nums">
      <span className="text-dp-ok">+{file.added ?? 0}</span> <span className="text-dp-danger">−{file.removed ?? 0}</span>
    </span>
  );
}

function Diff({ folder, file, base }: { folder: string; file: ChangedFile; base: string | null }) {
  const t = followerMessages.changes;
  const words = useMessages(reviewMessages);
  const diff = useRead(`diff:${folder}:${file.path}:${base ?? ""}`, () => reviewFileDiff(folder, file, base), EVERY_MS);
  const read = useMemo(() => (diff.state === "ready" ? parseDiff(diff.value) : null), [diff]);
  return (
    <>
      <PaneHead>
        <span className="truncate font-mono text-xs text-dp-text-2">{file.path}</span>
        <span className="shrink-0 text-xs text-dp-text-3">{words.status[file.status]}</span>
      </PaneHead>
      {diff.state === "error" && <InlineProblem place="list" title={t.fileFailed} error={diff.error} action={{ label: followerMessages.states.retry, onClick: diff.again }} />}
      {diff.state === "loading" && <PaneNote>{followerMessages.loading}</PaneNote>}
      {read &&
        (read.binary || read.lines.length === 0 ? (
          <PaneNote>{t.binary}</PaneNote>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5 select-text">
            <div className="w-max min-w-full">
              {read.lines.slice(0, MAX_LINES).map((line, i) => (
                <DiffRow key={i} line={line} />
              ))}
            </div>
          </div>
        ))}
    </>
  );
}
