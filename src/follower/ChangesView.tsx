import { useMemo, useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { reviewChanges, reviewDefaultBase, reviewFileDiff, type ChangedFile } from "@/ipc/review";
import { cn } from "@/lib/utils";
import { DiffRow, FILE_STATUS, MAX_LINES } from "@/review/DiffRow";
import { parseDiff } from "@/review/diff";
import { baseName } from "@/studio/tree";
import { useMessages } from "@/i18n";
import { reviewMessages } from "@/review/messages";
import { followerMessages } from "./messages";
import { ListRow, Page, PaneHead, PaneNote } from "./Page";
import { useRead } from "./useRead";

const EVERY_MS = 10_000;

/** What changed in the project's folder: not committed yet, or since its branch left the default one. */
export function ChangesView({ folder }: { folder: string }) {
  const t = followerMessages.changes;
  const [whole, setWhole] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const base = useRead(`base:${folder}`, () => reviewDefaultBase(folder));
  const against = whole && base.state === "ready" ? base.value : null;
  const changes = useRead(`changes:${folder}:${against ?? ""}`, () => reviewChanges(folder, against), EVERY_MS);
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
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
            {changes.state === "loading" && <p className="p-2 text-(length:--text-ui) text-dp-text-2">{followerMessages.loading}</p>}
            {changes.state === "error" && <InlineProblem place="list" title={t.failed} error={changes.error} action={{ label: followerMessages.states.retry, onClick: changes.again }} />}
            {changes.state === "ready" && files.length === 0 && <p className="p-2 text-(length:--text-ui) text-dp-text-2">{t.none}</p>}
            {files.map((one) => (
              <ListRow key={one.path} on={one.path === path} title={one.path} onClick={() => setPath(one.path)}>
                <span className={cn("w-3 shrink-0 font-mono text-xs", FILE_STATUS[one.status].tone)}>{FILE_STATUS[one.status].letter}</span>
                <span className="shrink-0 truncate max-w-[60%]">{baseName(one.path)}</span>
                <span className="min-w-0 truncate text-xs text-dp-text-3">{one.path.slice(0, -baseName(one.path).length - 1)}</span>
                <Counts file={one} />
              </ListRow>
            ))}
          </div>
          {files.length > 0 && <p className="shrink-0 border-t border-dp-line px-4 py-2 text-xs text-dp-text-2">{t.count(files.length)}</p>}
        </>
      }
    >
      {file ? <Diff key={`${file.path}:${against ?? ""}`} folder={folder} file={file} base={against} /> : <PaneNote>{t.pick}</PaneNote>}
    </Page>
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
