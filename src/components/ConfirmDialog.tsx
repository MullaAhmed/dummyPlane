import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { INSTANT } from "@/lib/answerHold";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { answerConfirm, usePendingConfirm } from "./confirm";

/**
 * The question `confirmAction` asks, built like the close dialogs
 * (shell/CloseGroupDialog.tsx): Cancel first, so the keyboard starts on the
 * safe answer, and a destructive action in the danger tone. A new question takes the place of the one open: its yes waits
 * until it can have been read.
 */
export function ConfirmDialog() {
  const pending = usePendingConfirm();
  const hold = useAnswerHold(pending);
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && answerConfirm(false)}>
      <DialogContent ref={hold} showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{pending?.title}</DialogTitle>
          <DialogDescription className="whitespace-pre-line">{pending?.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <QuietButton {...INSTANT} onClick={() => answerConfirm(false)}>{pending?.cancel}</QuietButton>
          {pending?.destructive ? (
            <Button variant="destructive" size="lg" onClick={() => answerConfirm(true)}>
              {pending.confirm}
            </Button>
          ) : (
            <AccentButton size="lg" onClick={() => answerConfirm(true)}>
              {pending?.confirm}
            </AccentButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
