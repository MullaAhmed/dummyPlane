import { useRef, useSyncExternalStore } from "react";
import { TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { approvalText } from "@/engine/approvalText";
import { INSTANT } from "@/lib/answerHold";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { answerApproval, approvalState, watchApproval } from "../setupApproval";
import { Code } from "./Code";
import { freshMessages } from "./messages";

const t = freshMessages.approval;

/**
 * The question before a project's commands run in a new worktree, one for the whole app: without it the answer is no.
 * Each command stands whole, as the yes is for that exact text; closed, or left, it is a no. "Don't run" has the
 * keyboard first: the commands come from the project's files, which anyone who works on it may have changed. A new request
 * takes the place of the one open: its Run waits until it can have been read.
 */
export function SetupApproval() {
  const { request, open } = useSyncExternalStore(watchApproval, approvalState);
  const no = useRef<HTMLButtonElement>(null);
  const hold = useAnswerHold(request?.id);
  if (!request) return null;
  // What a screen would not draw is named in its place. One too long to be read whole gets no Run: nobody read it.
  const commands = request.commands.map(approvalText);
  const hidden = [...new Set(commands.flatMap((command) => command.hidden))];
  const tooLong = commands.some(({ cut }) => cut);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && answerApproval(request.id, false)}>
      <DialogContent
        ref={hold}
        showCloseButton={false}
        data-setup-approval=""
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          no.current?.focus();
        }}
        className="flex max-h-[85vh] flex-col sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.body(request.project)}</DialogDescription>
        </DialogHeader>
        <ol className="flex min-h-0 flex-col gap-2 overflow-y-auto">
          {commands.map(({ text }, index) => (
            <li key={index} className="shrink-0">
              <Code>{text}</Code>
            </li>
          ))}
        </ol>
        {(hidden.length > 0 || tooLong) && (
          <p className="flex items-start gap-1.5 text-xs leading-4 text-dp-text">
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-dp-wait" />
            <span>{[hidden.length > 0 ? t.hidden(hidden) : "", tooLong ? t.tooLong : ""].filter(Boolean).join(". ")}</span>
          </p>
        )}
        <p className="text-xs leading-4 text-dp-text-2">{t.once}</p>
        <DialogFooter>
          <QuietButton ref={no} {...INSTANT} onClick={() => answerApproval(request.id, false)}>
            {t.no}
          </QuietButton>
          {!tooLong && (
            <AccentButton size="lg" onClick={() => answerApproval(request.id, true)}>
              {t.run}
            </AccentButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
