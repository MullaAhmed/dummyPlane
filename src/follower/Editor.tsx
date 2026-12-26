import { useEffect, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { isDirty, type FileSession } from "@/studio/fileSession";
import { DiskBanner } from "@/studio/parts";
import { useDiskWatch, useSaveKey } from "@/studio/sessionEffects";
import { followerMessages } from "./messages";
import { PaneHead, PaneNote } from "./Page";

const t = followerMessages.edit;

interface Props {
  session: FileSession;
  /** What is changed, by its name. */
  title: ReactNode;
  /** The field's name, for a screen reader. */
  label: string;
  /** Ends the editing; the caller asks first when words are not saved. */
  onDone: () => void;
  /** Gives the words up, the text being gone from the PC. */
  onDrop: () => void;
  /** One that was deleted on the PC can be made again from here. */
  recreates?: boolean;
  /** The field, in place of a plain one. */
  children?: ReactNode;
}

/** A text of the PC's being changed here: what stands against the version it was read at, and both texts when it moved. */
export function Editor({ session, title, label, onDone, onDrop, recreates = true, children }: Props) {
  const { loading, refused, disk, error, saving, draft, version } = useStore(session);
  const dirty = useStore(session, isDirty);
  // Only of a save made here: a text just opened was not saved by anyone.
  const [wrote, setWrote] = useState<string | null>(null);
  useDiskWatch(session);
  const save = async () => {
    if (await session.getState().save()) setWrote(session.getState().version);
  };
  useSaveKey(() => void save());

  // Saved here, and the answer lost with the connection: the PC has these very words, and there is nothing to choose.
  const moved = disk?.version ?? null;
  useEffect(() => {
    if (moved === null) return;
    let gone = false;
    void session
      .getState()
      .peek()
      .then((theirs) => {
        const now = session.getState();
        if (!gone && theirs === now.draft && now.disk?.version === moved) void now.reload();
      });
    return () => {
      gone = true;
    };
  }, [session, moved]);

  return (
    <>
      <PaneHead>
        <span className="min-w-0 truncate">{title}</span>
        <span role="status" className="ml-auto shrink-0 text-xs text-dp-text-2">
          {saving ? t.saving : dirty ? t.unsaved : wrote !== null && wrote === version ? t.saved : ""}
        </span>
        <Button variant="ghost" size="sm" onClick={onDone}>
          {t.done}
        </Button>
        <AccentButton size="sm" disabled={!dirty || saving || disk !== null} onClick={() => void save()}>
          {t.save}
        </AccentButton>
      </PaneHead>
      {disk && <DiskBanner session={session} disk={disk} recreates={recreates} onDrop={onDrop} />}
      {error && <InlineProblem place="band" title={t.failed} next={t.kept} error={error} />}
      {loading ? (
        <PaneNote>{followerMessages.loading}</PaneNote>
      ) : refused ? (
        <InlineProblem place="list" title={followerMessages.code.fileFailed} error={refused} />
      ) : (
        (children ?? (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <Textarea autoFocus aria-label={label} value={draft} spellCheck={false} onChange={(event) => session.getState().edit(event.target.value)} className="mx-auto min-h-full max-w-3xl resize-none leading-6" />
          </div>
        ))
      )}
    </>
  );
}

/** A question before something goes: No is the answer that dismisses. */
export function AskFirst({ title, body, yes, onYes, onNo }: { title: string; body: string; yes: string; onYes: () => void; onNo: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onNo()}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <QuietButton onClick={onNo}>{t.cancel}</QuietButton>
          <Button variant="destructive" size="lg" onClick={onYes}>
            {yes}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
