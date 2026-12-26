import { useDeferredValue, useMemo, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { InlineProblem } from "@/components/InlineProblem";
import { Input } from "@/components/ui/input";
import { studioTree } from "@/ipc/studio";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { buildTree, toggle, visibleRows } from "@/studio/tree";
import { FileText } from "./FileView";
import { followerMessages } from "./messages";
import { ListRow, Page, PaneHead, PaneNote } from "./Page";
import { useRead } from "./useRead";

/** The rows drawn at once: a search narrows a list that is longer. */
const MOST_ROWS = 1500;

/** The project's files, to read. */
export function CodeView({ projectId }: { projectId: string }) {
  const t = followerMessages.code;
  const tree = useRead(`tree:${projectId}`, () => studioTree(projectId));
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
              </ListRow>
            ))}
            {tree.state === "ready" && tree.value.truncated && <p className="p-2 text-xs text-dp-text-2">{t.truncated}</p>}
          </div>
        </>
      }
    >
      {path === null ? (
        <PaneNote>{t.pick}</PaneNote>
      ) : (
        <>
          <PaneHead>
            <span className="truncate font-mono text-xs text-dp-text-2">{path}</span>
          </PaneHead>
          <div key={path} className="min-h-0 flex-1 overflow-auto select-text">
            <FileText projectId={projectId} path={path} />
          </div>
        </>
      )}
    </Page>
  );
}
