import { useCallback, useEffect, useRef, useState } from "react";
import { FolderOpen } from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText, formatAgo } from "@/lib/format";
import { toastError } from "@/lib/errorToast";
import { GROUP_HEADING } from "@/settings/parts";
import { QuietButton } from "@/shell/buttons";
import { removeScratch, scratchFolders, type ScratchFolder } from "../agentsFolder";
import { folderMessages } from "./folderMessages";
import { diskSize } from "./messages";

const t = folderMessages.scratch;
/** How many are shown before "Show more": a long run leaves dozens. */
const SHOWN = 8;

/**
 * The temporary files the project's agents left, a folder for each agent or task, the last changed first. Each opens,
 * and goes once asked; one of an agent at work has no way to it, and says whose it is. Read when the list is, `turn`.
 */
export function ScratchList({ project, turn }: { project: string; turn: unknown }) {
  const [folders, setFolders] = useState<ScratchFolder[] | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [asking, setAsking] = useState<ScratchFolder | null>(null);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const asked = useRef(0);
  const look = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const read = await scratchFolders(project);
      if (mine !== asked.current) return;
      setFolders(read);
      setProblem(null);
    } catch (error) {
      if (mine === asked.current) setProblem(error);
    }
  }, [project]);
  useEffect(() => {
    void look();
    return () => void asked.current++;
  }, [look, turn]);

  const remove = async (folder: ScratchFolder) => {
    setRemoving((was) => new Set(was).add(folder.path));
    await removeScratch(project, folder.path).catch((error: unknown) => toastError(t.stayed(folder.name), { error }));
    await look();
    setRemoving((was) => new Set([...was].filter((path) => path !== folder.path)));
  };
  if (problem !== null) return <InlineProblem place="list" title={t.failed} error={errorText(problem)} />;
  if (!folders || folders.length === 0) return null;
  const total = folders.reduce((sum, { bytes }) => sum + bytes, 0);
  const cut = folders.some(({ atLeast }) => atLeast);
  return (
    <section data-scratch-list="" aria-labelledby="worktrees-scratch" className="mb-6">
      <div className="mb-2">
        <h4 id="worktrees-scratch" className={GROUP_HEADING}>
          {t.title} <span className="ml-1 font-mono text-xs font-normal text-dp-text-2 tabular-nums">{t.total(folders.length, t.size(diskSize(total), cut))}</span>
        </h4>
        <p className="text-xs leading-4 text-dp-text-2">{t.hint}</p>
      </div>
      <ul className="divide-y divide-dp-line overflow-hidden rounded-lg border border-dp-line">
        {(all ? folders : folders.slice(0, SHOWN)).map((folder) => {
          const held = folder.heldBy.length > 0 ? t.heldBy(folder.heldBy) : folder.fresh ? t.fresh : null;
          const facts = [t.size(diskSize(folder.bytes), folder.atLeast), ...(folder.changed === null ? [] : [t.changed(formatAgo(folder.changed))]), ...(held ? [held] : [])];
          const going = removing.has(folder.path);
          return (
            <li key={folder.path} data-scratch={folder.name} className="flex min-h-11 items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p title={folder.path.replace(/\\/g, "/")} className="truncate text-(length:--text-ui) leading-5 font-medium text-dp-text">
                  {folder.name}
                </p>
                <p className="text-xs leading-4 text-dp-text-2">
                  <Figures text={facts.join(" · ")} />
                </p>
              </div>
              <QuietButton size="sm" aria-label={t.open(folder.name)} onClick={() => void revealItemInDir(folder.path).catch((error: unknown) => toastError(folderMessages.openFailed, { error }))}>
                <FolderOpen aria-hidden className="size-3.5" />
                {folderMessages.open}
              </QuietButton>
              {!held && (
                <QuietButton size="sm" aria-label={t.removeOf(folder.name)} disabled={going} onClick={() => setAsking(folder)}>
                  {going ? t.removing : t.remove}
                </QuietButton>
              )}
            </li>
          );
        })}
      </ul>
      {!all && folders.length > SHOWN && (
        <QuietButton size="sm" className="mt-2" onClick={() => setAll(true)}>
          {t.more(folders.length - SHOWN)}
        </QuietButton>
      )}
      {asking && <Ask folder={asking} close={() => setAsking(null)} yes={() => void remove(asking)} />}
    </section>
  );
}

function Ask({ folder, yes, close }: { folder: ScratchFolder; yes: () => void; close: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={false}
        data-remove-scratch=""
        // The safe answer has the keyboard.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        className="sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{t.ask(folder.name)}</DialogTitle>
          <DialogDescription>{t.askBody(t.size(diskSize(folder.bytes), folder.atLeast))}</DialogDescription>
        </DialogHeader>
        <p className="font-mono text-xs leading-5 break-all text-dp-text-2 select-text">{folder.path.replace(/\\/g, "/")}</p>
        <DialogFooter>
          <QuietButton ref={cancel} onClick={close}>
            {t.cancel}
          </QuietButton>
          <Button
            variant="destructive"
            size="lg"
            onClick={() => {
              close();
              yes();
            }}
          >
            {t.yes}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
