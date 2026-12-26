import { lazy, Suspense, useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useStore } from "zustand";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { studioRead, studioTree, studioVersion } from "@/ipc/studio";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import type { StudioIo } from "@/studio/fileSession";
import { baseName, buildTree, toggle, visibleRows } from "@/studio/tree";
import { saveFile } from "./changes";
import { draftOf, dropDraft, hasDraft, useDrafts } from "./drafts";
import { AskFirst, Editor } from "./Editor";
import { FileText } from "./FileView";
import { followerMessages } from "./messages";
import { ListRow, Page, PaneHead, PaneNote } from "./Page";
import { useRead } from "./useRead";

// The editor comes when a file is first changed: a page that only reads never loads it.
const CodeEditor = lazy(() => import("@/studio/CodeEditor").then((m) => ({ default: m.CodeEditor })));

/** The rows drawn at once: a search narrows a list that is longer. */
const MOST_ROWS = 1500;

/** The files agents take their instructions from, in any folder. */
const AGENTS_READ = new Set(["agents.md", "agents.override.md", "claude.md", "claude.local.md", "gemini.md", "grok.md", "qwen.md", "copilot-instructions.md", ".cursorrules", ".windsurfrules", ".clinerules", ".rules"]);
const agentsRead = (path: string) => AGENTS_READ.has(baseName(path).toLowerCase());

const draftKey = (projectId: string, path: string) => `file:${projectId}:${path}`;

/** The project's files, to read and to change. */
export function CodeView({ projectId }: { projectId: string }) {
  const t = followerMessages.code;
  const tree = useRead(`tree:${projectId}`, () => studioTree(projectId));
  const drafts = useDrafts();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [path, setPath] = useState<string | null>(null);
  const wanted = useDeferredValue(query);
  const nodes = useMemo(() => (tree.state === "ready" ? buildTree(tree.value.entries) : []), [tree]);
  const rows = useMemo(() => visibleRows(nodes, open, wanted), [nodes, open, wanted]);
  return (
    <Page
      listLabel={t.files}
      list={
        <>
          <div className="flex shrink-0 items-center gap-1 p-2">
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.find} aria-label={t.find} className="h-8" />
            <IconButton label={t.refresh} onClick={tree.again}>
              <RefreshCw />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {tree.state === "loading" && <p className="p-2 text-(length:--text-ui) text-dp-text-2">{followerMessages.loading}</p>}
            {tree.state === "error" && <InlineProblem place="list" title={t.failed} error={tree.error} action={{ label: followerMessages.states.retry, onClick: tree.again }} />}
            {tree.state === "ready" && rows.length === 0 && <p className="p-2 text-(length:--text-ui) text-dp-text-2">{t.none}</p>}
            {rows.slice(0, MOST_ROWS).map(({ node, depth, expanded }) => (
              <ListRow key={node.path} depth={depth} on={node.path === path} title={node.path} onClick={() => (node.kind === "dir" ? setOpen(toggle(open, node.path)) : setPath(node.path))}>
                {node.kind === "dir" ? <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-2", expanded && "rotate-90")} /> : <span aria-hidden className="w-3.5 shrink-0" />}
                <span className="truncate">{node.name}</span>
                {drafts.has(draftKey(projectId, node.path)) && <span className="ml-auto shrink-0 text-xs text-dp-text-2">{followerMessages.edit.unsaved}</span>}
              </ListRow>
            ))}
            {tree.state === "ready" && tree.value.truncated && <p className="p-2 text-xs text-dp-text-2">{t.truncated}</p>}
          </div>
        </>
      }
    >
      {path === null ? <PaneNote>{t.pick}</PaneNote> : <OneFile key={path} projectId={projectId} path={path} />}
    </Page>
  );
}

function OneFile({ projectId, path }: { projectId: string; path: string }) {
  const t = followerMessages.code;
  // One left with unsaved words opens where it was left.
  const [editing, setEditing] = useState(() => hasDraft(draftKey(projectId, path)));
  /** Whether the PC lets a browser change it; null until it was read. */
  const [file, setFile] = useState<{ atPc: boolean } | null>(null);
  const name = (
    <>
      <span className="font-mono text-xs text-dp-text-2">{path}</span>
      {agentsRead(path) && <span className="ml-3 text-xs text-dp-text-2">{t.agentsRead}</span>}
    </>
  );
  if (editing) return <FileEditor projectId={projectId} path={path} title={name} onDone={() => setEditing(false)} />;
  return (
    <>
      <PaneHead>
        <span className="min-w-0 truncate">{name}</span>
        {file &&
          (file.atPc ? (
            <span className="ml-auto shrink-0 text-xs text-dp-text-2">{t.atPc}</span>
          ) : (
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setEditing(true)}>
              {t.edit}
            </Button>
          ))}
      </PaneHead>
      <div className="min-h-0 flex-1 overflow-auto select-text">
        <FileText projectId={projectId} path={path} onRead={({ atPc }) => setFile((was) => (was?.atPc === (atPc === true) ? was : { atPc: atPc === true }))} />
      </div>
    </>
  );
}

const ioOf = (projectId: string): StudioIo => ({
  read: (path) => studioRead(projectId, path),
  version: (path) => studioVersion(projectId, path),
  // Deleted meanwhile: Rust makes no file for a browser, and the banner offers none.
  write: async (path, text, expected) => (expected === null ? { status: "conflict", disk: null } : saveFile(projectId, path, text, expected)),
});

function FileEditor({ projectId, path, title, onDone }: { projectId: string; path: string; title: ReactNode; onDone: () => void }) {
  const key = draftKey(projectId, path);
  const [session] = useState(() => draftOf(key, path, ioOf(projectId)));
  const [asking, setAsking] = useState(false);
  const revision = useStore(session, (s) => s.revision);
  const draft = useStore(session, (s) => s.draft);
  const leave = () => {
    dropDraft(key);
    onDone();
  };
  return (
    <>
      <Editor session={session} title={title} label={path} recreates={false} onDrop={leave} onDone={() => (hasDraft(key) ? setAsking(true) : leave())}>
        <Suspense fallback={<PaneNote>{followerMessages.loading}</PaneNote>}>
          <div className="min-h-0 flex-1">
            <CodeEditor path={path} text={draft} revision={revision} onChange={(text) => session.getState().edit(text)} onSave={() => void session.getState().save()} />
          </div>
        </Suspense>
      </Editor>
      {asking && <LeaveDraft name={path} onYes={leave} onNo={() => setAsking(false)} />}
    </>
  );
}

/** Before the words not saved are given up. */
export const LeaveDraft = ({ name, onYes, onNo }: { name: string; onYes: () => void; onNo: () => void }) => (
  <AskFirst title={followerMessages.edit.leave(name)} body={followerMessages.edit.leaveBody} yes={followerMessages.edit.leaveYes} onYes={onYes} onNo={onNo} />
);
