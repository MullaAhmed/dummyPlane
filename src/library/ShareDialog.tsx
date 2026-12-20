import { useCallback, useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/EmptyState";
import { InlineProblem } from "@/components/InlineProblem";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { previewShare } from "./ipc";
import { libraryMessages } from "./messages";
import { useLibrary } from "./store";
import type { LibraryItem, Own, ShareOutcome, SharePreview } from "./types";
import { noteLines } from "./view";

/** One of the user's own to share. `seen`: the shared item it replaces, as the person was shown it; null for a new one. */
export interface Sharing {
  own: Own;
  name: string;
  seen: LibraryItem | null;
}

type Read = { preview: SharePreview } | { error: unknown } | null;

/** What would be written, shown before it is: what is refused, left out or worth a look, and the file itself. */
export function ShareDialog({ projectId, sharing, onShow, onClose }: { projectId: string; sharing: Sharing; onShow: (id: string) => void; onClose: () => void }) {
  const t = useMessages(libraryMessages);
  const { own, name, seen } = sharing;
  const [read, setRead] = useState<Read>(null);
  const [outcome, setOutcome] = useState<Exclude<ShareOutcome, { status: "saved" }> | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = useCallback(() => {
    setRead(null);
    previewShare(projectId, own).then(
      (preview) => setRead({ preview }),
      (error: unknown) => setRead({ error }),
    );
  }, [projectId, own]);
  useEffect(ask, [ask]);

  const preview = read && "preview" in read ? read.preview : null;
  // Rust may refuse at the write what it let through before: a file of the project changed meanwhile.
  const notes = outcome?.status === "refused" ? outcome.notes : (preview?.notes ?? null);
  const refused = notes !== null && notes.refused.length > 0;
  const conflict = outcome?.status === "conflict" ? outcome : null;

  const share = async () => {
    setBusy(true);
    try {
      const answer = await useLibrary.getState().share(projectId, own, seen);
      if (answer.status !== "saved") return setOutcome(answer);
      toast.success(t.shared(answer.item?.name ?? name), { description: t.committed });
      onShow(`shared:${own.kind}:${own.key}`);
      onClose();
    } catch (error) {
      toastError(t.shareFailed, { error });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} data-share-dialog className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.shareTitle(name)}</DialogTitle>
          <DialogDescription>{seen ? t.replaces : t.shareHint}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          {conflict ? (
            <Lines kind="conflict" title={t.conflict} />
          ) : read === null ? (
            <EmptyState grace>{t.preparing}</EmptyState>
          ) : "error" in read ? (
            <InlineProblem title={t.previewFailed} error={read.error} action={{ label: t.retry, onClick: ask }} />
          ) : refused ? (
            <Lines kind="refused" title={t.refusedTitle} lines={noteLines(notes.refused)} />
          ) : (
            <>
              {notes && notes.leftOut.length > 0 && <Lines kind="leftOut" lines={noteLines(notes.leftOut)} />}
              {notes && notes.warned.length > 0 && <Lines kind="warned" title={t.warnedTitle} lines={noteLines(notes.warned)} />}
              {notes && notes.needs.length > 0 && <Lines kind="needs" lines={noteLines(notes.needs)} />}
              {preview?.text && (
                <details className="text-(length:--text-ui) text-dp-text-2">
                  <summary className="w-fit cursor-pointer rounded-sm outline-none hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70">{t.seeFile}</summary>
                  <pre tabIndex={0} className="mt-2 max-h-60 overflow-auto rounded-lg border border-dp-line px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap text-dp-text outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
                    {preview.text}
                  </pre>
                </details>
              )}
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <QuietButton onClick={onClose}>{t.cancel}</QuietButton>
          {conflict ? (
            <AccentButton
              size="lg"
              data-look-again
              onClick={() => {
                onShow(conflict.item?.id ?? `shared:${own.kind}:${own.key}`);
                onClose();
              }}
            >
              {t.lookAgain}
            </AccentButton>
          ) : (
            preview !== null &&
            !refused && (
              <AccentButton size="lg" data-confirm-share disabled={busy || preview.text === null} onClick={() => void share()}>
                {t.confirmShare}
              </AccentButton>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A list of what Rust says of a file; a refusal and a warning wear the warning's mark. No title where each line says
 * what it is by itself ("Left out, …", "Each person needs their own: …").
 */
export function Lines({ kind, title, lines = [] }: { kind: "refused" | "conflict" | "warned" | "leftOut" | "needs" | "along"; title?: string; lines?: string[] }) {
  const warns = kind === "refused" || kind === "conflict" || kind === "warned";
  return (
    <div data-notes={kind} className="flex gap-2">
      {warns && <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-wait" />}
      <div className="flex min-w-0 flex-col gap-0.5">
        {title && <p className="text-(length:--text-ui) font-medium text-dp-text">{title}</p>}
        {lines.map((line) => (
          <p key={line} className="text-(length:--text-ui) leading-5 break-words text-dp-text-2">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
