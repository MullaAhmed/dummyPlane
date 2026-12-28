import { useRef, useState } from "react";
import { toast } from "sonner";
import { AGENTS } from "@/agents/catalog";
import type { StartAnswer, StartPlace } from "@/agents/startQuestion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { INSTANT } from "@/lib/answerHold";
import { toastError } from "@/lib/errorToast";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { setupMessages } from "../setupMessages";
import { useSetup, type Decide } from "../setupStore";
import type { SetupWaiting } from "../types";
import { useSetupActs } from "./acts";
import { ChangedNotice } from "./Texts";
import { canApprove, WaitsList, WaitsSummary } from "./WaitsList";

/** The programs that cannot start without a part of the project's setup: they wait for an approval. */
const ALL_OR_NOTHING: readonly StartPlace["program"][] = ["gemini", "grok"];

/**
 * The question before an agent the person starts, when something of the project's setup is not approved, and before their
 * message to a chat that would work without a check nobody decided on (`place.message`). What is sent is
 * what the list showed, never a later reading. Closed or left, nothing starts. Cancel has the keyboard first: what is
 * asked about comes from files anyone who works on the project may have changed.
 */
export default function SetupQuestion({ project, place, waiting: first, onAnswer }: { project: string; place: StartPlace; waiting: SetupWaiting; onAnswer: (answer: StartAnswer) => void }) {
  const t = useMessages(setupMessages);
  const acts = useSetupActs();
  const [waiting, setWaiting] = useState(first);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  // A list that changed takes the place of the one that was read.
  const hold = useAnswerHold(waiting);
  const program = AGENTS[place.program].label;
  const notKept = place.message ? t.decideNotSent : t.decideFailed;
  const wholeOnly = ALL_OR_NOTHING.includes(place.program);
  const shown = waiting.waits.filter((one) => !one.declined);
  const approvable = shown.filter(canApprove);
  const known = shown.some((one) => one.change === "changed" || one.files.some((file) => file.change === "changed"));

  const decide = async (how: Decide, list: typeof shown) => {
    setBusy(true);
    try {
      const decided = await useSetup.getState().decide(how, place.projectId, place, list);
      // Something is no longer what was on screen. Nothing was done: the new list is asked about, if any is left.
      if (decided.status === "changed" && decided.now.ask) {
        setWaiting(decided.now);
        setChanged(true);
        return;
      }
      if (decided.status === "done" && !decided.saved) toast.warning(t.notSaved);
      onAnswer("start");
    } catch (error) {
      toastError(notKept, { error });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onAnswer("cancelled")}>
      <DialogContent
        ref={hold}
        showCloseButton={false}
        data-setup-question=""
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        // Wide enough that a command reads on a line or two; never taller than a screenful, the list scrolling between
        // what it is about and the answers.
        className="max-h-[min(calc(100dvh-120px),50rem)] sm:max-w-[42rem]"
      >
        {/* What it is about, with how much waits, stays over the list as the footer stays under it: a line marks each edge of what scrolls. */}
        <DialogHeader className="-mx-4 border-b border-dp-line px-4 pb-3">
          <DialogTitle className="text-balance">{t.title(project, known)}</DialogTitle>
          {place.browser !== undefined && <p className="text-(length:--text-ui) font-medium break-words text-dp-text">{t.fromBrowser(place.browser)}</p>}
          <DialogDescription>{place.message ? t.holdsMessage : wholeOnly ? t.needsAnswer(program) : t.asks(program)}</DialogDescription>
          <div className="mt-1">
            <WaitsSummary projectId={place.projectId} folder={place.folder} waiting={{ ...waiting, waits: shown }} />
          </div>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {changed && <ChangedNotice />}
          <WaitsList projectId={place.projectId} folder={place.folder} waiting={{ ...waiting, waits: shown }} />
        </DialogBody>
        <DialogFooter>
          <QuietButton ref={cancel} {...INSTANT} onClick={() => onAnswer("cancelled")}>
            {t.cancel}
          </QuietButton>
          {acts && !wholeOnly && (
            <Button type="button" variant="outline" size="lg" className="text-(length:--text-ui) font-normal" data-start-without="" disabled={busy} onClick={() => void decide(acts.startWithout, shown)}>
              {place.message ? t.sendWithout : t.startWithout}
            </Button>
          )}
          {acts && approvable.length > 0 && (
            <AccentButton size="lg" data-approve="" disabled={busy} onClick={() => void decide(acts.approve, approvable)}>
              {place.message ? t.approveAndSend : t.approveAndStart}
            </AccentButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
