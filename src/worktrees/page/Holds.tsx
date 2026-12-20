import type { ReactNode } from "react";
import { Figures } from "@/components/Figures";
import type { Offer, Rebuildable } from "../ipc";
import { diskSize, worktreesMessages as t } from "./messages";
import { asideFolder, ignoredOf } from "./view";

/** What git does not have in a worktree, and what becomes of each when it is removed: said before, in the list and in the question. */
export function Holds({ offer, keptFolder, size }: { offer: Offer; keptFolder: string; size: Rebuildable | "failed" | undefined }) {
  const { aside, copies, unlisted } = ignoredOf(offer);
  const measured = size === "failed" ? undefined : size;
  // The app measured them: the largest first, each with its size. Until then their names alone.
  const rebuilt = measured ? measured.entries : offer.rebuildable.map((path) => ({ path, bytes: 0, atLeast: true }));
  const rebuiltCount = measured?.count ?? offer.rebuildableCount;
  if (aside.length + copies.length + unlisted + rebuiltCount === 0) return <p className="text-xs text-dp-text-2">{t.confirm.nothingElse}</p>;
  return (
    <div className="flex flex-col gap-3">
      {aside.length + unlisted > 0 && (
        <Files data="aside" title={t.keptAside} hint={t.keptAsideIn(asideFolder(keptFolder, offer.name))} files={aside}>
          {unlisted > 0 && <p className="text-xs leading-4 text-dp-text">{t.cut(unlisted)}</p>}
        </Files>
      )}
      {copies.length > 0 && <Files data="copies" title={t.copies} hint={t.copiesHint} files={copies} />}
      {rebuiltCount > 0 && (
        <Files data="rebuilt" title={t.rebuilt} hint={size === undefined ? t.measuring : measured && measured.bytes > 0 ? t.frees(diskSize(measured.bytes), measured.atLeast) : undefined} files={rebuilt.slice(0, 5)}>
          {rebuiltCount > Math.min(5, rebuilt.length) && <p className="text-xs leading-4 text-dp-text-2">{t.more(rebuiltCount - Math.min(5, rebuilt.length))}</p>}
        </Files>
      )}
    </div>
  );
}

/** Files by name and size. One with nothing counted yet says no size: 0 bytes of "at least" is not a measure. */
function Files({ data, title, hint, files, children }: { data: string; title: string; hint?: string; files: readonly { path: string; bytes: number; atLeast: boolean }[]; children?: ReactNode }) {
  return (
    <section data-holds={data} className="flex min-w-0 flex-col gap-1">
      <h6 className="text-xs font-medium text-dp-text">{title}</h6>
      {hint && (
        <p className="text-xs leading-4 break-words text-dp-text-2">
          <Figures text={hint} />
        </p>
      )}
      <ul className="flex flex-col">
        {files.map(({ path, bytes, atLeast }) => (
          <li key={path} className="flex min-h-6 items-baseline gap-3 text-xs leading-5">
            <span className="min-w-0 font-mono break-all text-dp-text">{path}</span>
            {!(atLeast && bytes === 0) && (
              <span className="ml-auto shrink-0 text-dp-text-2">
                <Figures text={t.size(diskSize(bytes), atLeast)} />
              </span>
            )}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}
