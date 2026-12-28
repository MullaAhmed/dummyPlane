import { Loader2 } from "lucide-react";
import { Figures } from "@/components/Figures";
import { InlineProblem, type ProblemAction } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { Busy, Middle } from "./Busy";
import { UnlessDamaged } from "./Damaged";
import { RawWords } from "./ErrorWords";
import { chatMessages } from "./messages";
import { plainError } from "./plainError";
import type { ChatShown } from "./shown";

/**
 * The link's states with a conversation to show: while it reconnects the words stay, and the field says nothing can be
 * sent.
 */
export const talks = (link: ChatShown["link"]): boolean => link.state === "ready" || link.state === "reconnecting";

/** The engine is on its way: what is written and sent waits for it, and goes once it is there. */
export const starts = (link: ChatShown["link"]): boolean => link.state === "connecting" || link.state === "getting";

/** Before the chat can talk: the engine on its way to this PC, being checked, starting, missing, or out of reach; or the chat deleted. */
export function ChatLinkPane(props: { link: ChatShown["link"]; retry: () => void; close: () => void }) {
  return (
    <UnlessDamaged>
      <LinkPane {...props} />
    </UnlessDamaged>
  );
}

function LinkPane({ link, retry, close }: { link: ChatShown["link"]; retry: () => void; close: () => void }) {
  const t = useMessages(chatMessages).link;
  const action = { label: t.retry, onClick: retry };
  switch (link.state) {
    case "getting":
      return link.step === "check" ? <Busy text={t.checking} /> : <Getting share={link.share} />;
    case "getFailed":
    case "missing":
      return <InlineProblem {...problemOf(link, t)} action={action} />;
    case "error":
      return <Unreached link={link} action={action} />;
    case "gone":
      return (
        <Middle>
          <p role="status" className="text-(length:--text-ui) text-dp-text-2">
            {t.gone}
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={close}>
            {t.close}
          </Button>
        </Middle>
      );
    default:
      return <Busy text={t.connecting} />;
  }
}

type Failed = Extract<ChatShown["link"], { state: "getFailed" | "missing" | "error" }>;

/** What a failed link is called, what to do about it, and what was said of it. */
function problemOf(link: Failed, t: typeof chatMessages.link): { title: string; next?: string; error?: string } {
  if (link.state === "getFailed") return { title: t.getFailed, error: link.reason };
  if (link.state === "missing") return { title: t.missing, next: t.missingWhere, error: link.path };
  return plainError(link.message) ?? { title: t.failed, next: link.told ? undefined : t.failedNext, error: link.message };
}

/** The same over a conversation that stays in view (the Chat view's page), as a band. */
export function LinkBand({ link, trying, retry }: { link: ChatShown["link"]; trying: boolean; retry: () => void }) {
  const t = useMessages(chatMessages).link;
  if (trying) return <InlineProblem place="band" tone="info" role="status" title={t.connecting} />;
  if (link.state !== "getFailed" && link.state !== "missing" && link.state !== "error") return null;
  return <InlineProblem place="band" {...problemOf(link, t)} action={{ label: t.retry, onClick: retry }} />;
}

/** Out of reach: in plain words when the app knows why, the raw ones a press away; else what was said, as it was said. */
function Unreached({ link, action }: { link: Extract<Failed, { state: "error" }>; action: ProblemAction }) {
  const { message } = link;
  const plain = plainError(message);
  const t = useMessages(chatMessages).link;
  if (!plain) return <InlineProblem {...problemOf(link, t)} action={action} />;
  return (
    <Middle>
      <div className="flex max-w-md min-w-0 flex-col gap-2 text-left">
        <InlineProblem place="row" title={plain.title} next={plain.next} action={action} />
        <div className="pl-6">
          <RawWords text={message} />
        </div>
      </div>
    </Middle>
  );
}

/** The download: how much of it is here, as a figure and a bar. Its size not known yet, it only says it is on its way. */
function Getting({ share }: { share: number | null }) {
  const t = useMessages(chatMessages).link;
  const done = share === null ? null : Math.min(1, Math.max(0, share));
  const percent = done === null ? null : Math.floor(done * 100);
  return (
    <Middle>
      <div className="flex w-full max-w-72 flex-col gap-2">
        <div className="flex items-center gap-2 text-(length:--text-ui)">
          {percent === null && <Loader2 aria-hidden className="size-3.5 shrink-0 text-dp-text-2 dp-turning" />}
          <p className="font-medium text-dp-text">{t.getting}</p>
          {percent !== null && (
            <p className="ml-auto shrink-0 text-xs text-dp-text-2">
              <Figures text={t.share(percent)} />
            </p>
          )}
        </div>
        <div role="progressbar" aria-label={t.getting} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} className="h-1 overflow-hidden rounded-sm bg-dp-line">
          <div
            className="h-full origin-left bg-dp-accent transition-transform duration-(--dp-dur) ease-(--dp-ease-out) motion-reduce:transition-none"
            style={{ transform: `scaleX(${done ?? 0})` }}
          />
        </div>
        <p className="text-xs leading-4 text-dp-text-2">{t.gettingHint}</p>
      </div>
    </Middle>
  );
}
