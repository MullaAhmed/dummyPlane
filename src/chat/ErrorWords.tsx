import { useId, useState, type ReactNode } from "react";
import { ChevronRight, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chatMessages } from "./messages";
import { plainError } from "./plainError";

/** An error's own words, whole, behind a press: to read, or to copy into a report. */
export function RawWords({ text }: { text: string }) {
  const t = useMessages(chatMessages).plainErrors;
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="min-w-0">
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} className="flex items-center gap-1 rounded-sm text-xs text-dp-text-2 outline-none hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70">
        <ChevronRight aria-hidden className={cn("size-3 shrink-0 transition-[rotate] duration-(--dp-dur-fast) motion-reduce:transition-none", open && "rotate-90")} />
        {t.details}
      </button>
      {open && (
        <p id={id} data-raw-error="" className="mt-1 max-h-32 overflow-y-auto pl-4 font-mono text-xs break-words whitespace-pre-wrap text-dp-text-2 select-text">
          {text}
        </p>
      )}
    </div>
  );
}

/** What went wrong in a chat, set apart from the agent's words. `close`: the person may put it away. */
export function FailureBox({ children, className, close }: { children: ReactNode; className?: string; close?: () => void }) {
  const t = useMessages(chatMessages);
  return (
    <div data-chat-failure="" className={cn("flex min-w-0 items-start gap-2 rounded-lg border border-dp-danger/50 bg-dp-danger/10 px-3 py-2 text-(length:--text-ui) leading-5", className)}>
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-dp-danger" />
      <div className="min-w-0 flex-1">{children}</div>
      {close && (
        <Button type="button" size="icon-xs" variant="ghost" aria-label={t.closeError} title={t.closeError} className="-my-0.5 -mr-1 shrink-0" onClick={close}>
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

/** Why a turn ended, where it did, said once: what happened, its own words, and what to do next. */
export function RunFailure({ error }: { error: string }) {
  const t = useMessages(chatMessages);
  return (
    <FailureBox>
      {plainError(error) ? (
        <ErrorWords error={error} />
      ) : (
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="font-medium text-dp-text">{t.runStopped}</p>
          <p className="break-words text-dp-text select-text">{error}</p>
          <p className="text-dp-text-2">{t.runNext}</p>
        </div>
      )}
    </FailureBox>
  );
}

/** One error of a chat: in plain words with its own behind them when the app knows it, else its own words as they are. */
export function ErrorWords({ error }: { error: string }) {
  const plain = plainError(error);
  if (!plain) return <p className="break-words text-dp-text select-text">{error}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="font-medium text-dp-text">{plain.title}</p>
      <p className="text-dp-text-2">{plain.next}</p>
      <RawWords text={error} />
    </div>
  );
}
