import { useId, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Figures } from "@/components/Figures";
import { Checkbox } from "@/components/ui/checkbox";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { QuietButton } from "@/shell/buttons";
import type { Offer, Offers, Rebuildable } from "../ipc";
import { Holds } from "./Holds";
import { WarmButton } from "./WarmButton";
import { diskSize, worktreesMessages as t } from "./messages";
import { ignoredOf, keptFor, mayGo, mayGoFor, type WorktreesView } from "./view";

interface Props {
  offer: Offer;
  offers: Offers;
  view: WorktreesView;
  size: Rebuildable | "failed" | undefined;
  /** Absent for one that is kept: it has no way to a removal, and there is no force. */
  pick?: { on: boolean; disabled: boolean; toggle: () => void };
  /** Its whole size on the disk, measured ("6.1 GB"). */
  used?: string;
  /** What the cleanup does with it next, and when ("Build output goes in 5 h"). */
  soon?: string;
  /** The project's folder: its "Copy build files" button, opened. */
  project?: string;
}

/** A worktree: its name and branch, why it may go or every reason it is kept, and, opened, what git does not have of it. */
export function WorktreeRow({ offer, offers, view, size, pick, used, soon, project }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { name, branch } = offer;
  const { aside, unlisted } = ignoredOf(offer);
  const frees = size !== undefined && size !== "failed" && size.bytes > 0 ? t.frees(diskSize(size.bytes), size.atLeast) : null;
  const unsaved = offer.reasons.find((reason) => reason.kind === "unsaved");
  return (
    <li data-worktree={name} className={cn("flex flex-col", pick?.on && "bg-dp-hover")}>
      <div className="flex items-start gap-2 py-2.5">
        {pick && (
          <span className="flex h-5 w-4 shrink-0 items-center">
            <Checkbox aria-label={t.pick(name)} checked={pick.on} disabled={pick.disabled} onCheckedChange={pick.toggle} />
          </span>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-label={t.details(name)}
          onClick={() => setOpen((was) => !was)}
          className="group/row -mx-1 -my-1 flex min-w-0 flex-1 items-start gap-2 rounded-md px-1 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-(length:--text-ui) leading-5">
              <span className="font-medium text-dp-text">{name}</span>
              <span className="min-w-0 truncate font-mono text-xs text-dp-text-2">{branch ?? t.noBranch}</span>
            </span>
            <span data-why="" className="text-xs leading-4 text-pretty text-dp-text-2">
              <Figures text={mayGo(offer) ? [mayGoFor(offer, offers.main), ...(aside.length + unlisted > 0 ? [t.asideMark(aside.length + unlisted)] : []), ...(offer.keptCommits > 0 ? [t.commitsMark(offer.keptCommits)] : [])].join(" · ") : keptFor(offer, view, offers.main).join(" · ")} />
            </span>
            {soon && (
              <span data-soon="" className="text-xs leading-4 text-dp-text-3">
                <Figures text={soon} />
              </span>
            )}
          </span>
          {used && (
            <span data-used="" className="shrink-0 text-right text-xs leading-5 text-dp-text">
              <Figures text={used} />
            </span>
          )}
          {!used && mayGo(offer) && frees && (
            <span className="shrink-0 text-xs leading-5 text-dp-text-2">
              <Figures text={frees} />
            </span>
          )}
          <ChevronRight aria-hidden className={cn("mt-0.5 size-4 shrink-0 text-dp-text-3 group-hover/row:text-dp-text", open && "rotate-90")} />
        </button>
      </div>
      {open && (
        <div id={id} className={cn("flex flex-col gap-3 pb-3", pick && "pl-6")}>
          <div className="flex flex-col gap-0.5 text-xs leading-5">
            <h6 className="font-medium text-dp-text">{t.folder}</h6>
            <p className="font-mono break-all text-dp-text-2 select-text">{offer.path}</p>
            <div className="mt-1 flex flex-wrap gap-2">
              <QuietButton size="xs" onClick={() => void navigator.clipboard.writeText(offer.path).then(() => toast.success(t.pathCopied), (error: unknown) => toastError(t.copyFailed, { error }))}>
                {t.copyPath}
              </QuietButton>
              <QuietButton size="xs" onClick={() => void revealItemInDir(offer.path).catch((error: unknown) => toastError(t.openFailed, { error }))}>
                {t.openFolder}
              </QuietButton>
            </div>
          </div>
          {project && <WarmButton project={project} path={offer.path} />}
          {unsaved?.kind === "unsaved" && (
            <div className="flex flex-col text-xs leading-5">
              <h6 className="font-medium text-dp-text">{t.unsavedFiles}</h6>
              {unsaved.files.map((file) => (
                <span key={file} className="font-mono break-all text-dp-text-2">
                  {file}
                </span>
              ))}
              {unsaved.count > unsaved.files.length && <span className="text-dp-text-2">{t.more(unsaved.count - unsaved.files.length)}</span>}
            </div>
          )}
          <Holds offer={offer} size={size} />
        </div>
      )}
    </li>
  );
}
