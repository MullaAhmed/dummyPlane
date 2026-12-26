import { AccentButton, QuietButton } from "@/shell/buttons";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { closeAfterTelling, keepRunningStore, quitApp, useKeepRunning } from "@/app/keepRunning";
import { appMessages } from "@/app/messages";
import { useMessages } from "@/i18n";

/** The first close with "Keep running when closed" on: that it goes on, and where to find it. Escape keeps the window open. */
export function KeepRunningNotice() {
  const telling = useKeepRunning((s) => s.telling);
  const t = useMessages(appMessages).keepRunning;
  return (
    <Dialog open={telling} onOpenChange={(open) => !open && keepRunningStore.setState({ telling: false })}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <QuietButton onClick={() => void quitApp()}>{t.quit}</QuietButton>
          <AccentButton size="lg" autoFocus onClick={() => void closeAfterTelling()}>
            {t.close}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
