import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Figures } from "@/components/Figures";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { UnlessDamaged } from "./Damaged";
import { chatMessages } from "./messages";
import type { ChatShown } from "./shown";

/**
 * The link's states with a conversation to show: while it reconnects the words stay, and the field says nothing can be
 * sent; with the engine removed they stay too, and a message asks for it again.
 */
export const talks = (link: ChatShown["link"]): boolean => link.state === "ready" || link.state === "reconnecting" || link.state === "removed";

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
      return <InlineProblem title={t.getFailed} error={link.reason} action={action} />;
    case "missing":
      return <InlineProblem title={t.missing} next={t.missingWhere} error={link.path} action={action} />;
    case "error":
      return <InlineProblem title={t.failed} error={link.message} action={action} />;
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

const Middle = ({ children }: { children: ReactNode }) => <div className="flex min-h-0 flex-1 flex-col items-center justify-center p-6">{children}</div>;

const Busy = ({ text }: { text: string }) => (
  <Middle>
    <p role="status" className="flex items-center gap-2 text-(length:--text-ui) text-dp-text-2">
      <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />
      {text}
    </p>
  </Middle>
);

/** The download: how much of it is here, as a figure and a bar. Its size not known yet, it only says it is on its way. */
function Getting({ share }: { share: number | null }) {
  const t = useMessages(chatMessages).link;
  const done = share === null ? null : Math.min(1, Math.max(0, share));
  const percent = done === null ? null : Math.floor(done * 100);
  return (
    <Middle>
      <div className="flex w-full max-w-72 flex-col gap-2">
        <div className="flex items-center gap-2 text-(length:--text-ui)">
          {percent === null && <Loader2 aria-hidden className="size-3.5 shrink-0 text-dp-text-2 motion-safe:animate-spin" />}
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
