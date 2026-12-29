import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { useStore } from "zustand";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { DiffRow, MAX_LINES } from "@/review/DiffRow";
import { AccentButton } from "@/shell/buttons";
import type { FileSession, SessionState } from "./fileSession";
import { lineDiff } from "./lineDiff";
import { studioMessages } from "./messages";

/** The dialog's own classes center a small box; a studio fills the window, 16 px from its edges. */
export const FULL_WINDOW: ComponentProps<typeof DialogContent>["style"] = {
  display: "flex",
  flexDirection: "column",
  gap: 0,
  padding: 0,
  top: 16,
  left: 16,
  right: 16,
  bottom: 16,
  width: "auto",
  maxWidth: "none",
  translate: "none",
  overflow: "hidden",
};

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The Input of a panel's bar (the file filter, the notes' search): shadcn's Input at h-7. */
export const BAR_FIELD = "h-7 px-2 text-(length:--text-ui)";

/**
 * Where a tab's close question lies: under the tab strip, over the file's own bar (path, Save) and its disk question,
 * so the code under the pointer never moves down to make room for it. The parent holding the strip is `relative`.
 * On a solid ground: the bar it covers must not be read through it.
 */
export const OVER_THE_FILE = "dp-solid-ground absolute inset-x-0 top-full z-10";

/**
 * The one form of a decision about an open file: the disk moved under its changes, or a tab with unsaved changes is
 * closing. One line on the panel's surface, the question first, then its answers in the dialogs' order: the one that
 * dismisses (when there is one), the one that loses something (destructive), the one that keeps it (the accent), all
 * at `sm`. In the flow under the tab strip, or over it there (`OVER_THE_FILE`): one question shows at a time.
 */
export function DecisionBar({ question, className, children }: { question: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div role="alert" data-decision-bar className={cn("flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-dp-line bg-dp-surface px-3 py-1 text-sm text-dp-text", className)}>
      <span className="mr-auto min-w-0">{question}</span>
      {children}
    </div>
  );
}

/**
 * The disk no longer holds what the buffer knows: only the user decides, in the decision bar. Compare comes first
 * and in the accent: it loses nothing. The two answers that do lose something say what, in the danger ink.
 */
export function DiskBanner({ session, disk, onDrop, recreates = true, className }: { session: FileSession; disk: NonNullable<SessionState["disk"]>; onDrop?: () => void; /** A deleted file can be made again from here. */ recreates?: boolean; className?: string }) {
  const t = useMessages(studioMessages);
  const { reload, overwrite, dropFile, peek } = session.getState();
  const draft = useStore(session, (s) => s.draft);
  const gone = disk.version === null;
  // The disk's text while the comparison is open: read again at each opening, as the disk moves.
  const [theirs, setTheirs] = useState<string | null>(null);
  const diff = useMemo(() => (theirs === null ? null : lineDiff(theirs, draft, t.compareFold)), [theirs, draft, t]);
  // The disk moved again, or the question was answered: the comparison reads what it no longer is.
  useEffect(() => setTheirs(null), [disk.version]);
  const toggle = async () => setTheirs(theirs === null ? await peek() : null);
  return (
    <>
      <DecisionBar question={gone ? t.deletedOnDisk : t.changedOnDisk} className={className}>
        {gone ? (
          <>
            <Button variant="destructive" size="sm" onClick={onDrop ?? dropFile}>
              {t.drop}
            </Button>
            {recreates && (
              <AccentButton size="sm" onClick={() => void overwrite()}>
                {t.recreate}
              </AccentButton>
            )}
          </>
        ) : (
          <>
            <AccentButton size="sm" aria-pressed={theirs !== null} onClick={() => void toggle()}>
              {theirs === null ? t.compare : t.hideCompare}
            </AccentButton>
            <Button variant="destructive" size="sm" onClick={() => void reload()}>
              {t.takeDisk}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => void overwrite()}>
              {t.keepMine}
            </Button>
          </>
        )}
      </DecisionBar>
      {diff && (
        <div role="region" aria-label={t.compareLabel} data-compare className={cn("max-h-56 shrink-0 overflow-auto border-b border-dp-line bg-dp-field font-mono text-xs leading-5", className)}>
          {diff.length === 0 ? <p className="px-3 py-2 font-sans text-dp-text-2">{t.compareSame}</p> : diff.slice(0, MAX_LINES).map((line, i) => <DiffRow key={i} line={line} />)}
        </div>
      )}
    </>
  );
}
