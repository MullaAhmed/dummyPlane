import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { PinnedApproval } from "./ApprovalCard";
import { ChatComposer } from "./ChatComposer";
import { ChatFeed } from "./ChatFeed";
import { ChatLinkPane, talks } from "./ChatLinkPane";
import { chatMessages } from "./messages";
import { QueueList } from "./QueueList";
import type { ChatActions, ChatShown } from "./shown";

/** The bottom of the conversation is in sight: new words keep it there, while one reading higher up is left alone. */
const NEAR_BOTTOM_PX = 48;

/** The conversation's column where there is room: a line stays short enough to read. */
const COLUMN = "mx-auto w-full max-w-[46rem]";

export interface ChatBodyProps {
  shown: ChatShown;
  actions: ChatActions;
  /** The canvas's card scrolls the conversation itself (`chatWheel`) and gives its field the keyboard. */
  scrollRef?: RefObject<HTMLDivElement | null>;
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** The chat view: wider margins. */
  roomy?: boolean;
}

/**
 * A chat, whole: its conversation, then, under it and out of its scroll, what asks for an answer, what waits its turn
 * and the message field. The canvas's card and the chat view both draw this. No key typed in it climbs past it: on the
 * canvas Excalidraw would nudge, delete or undo with it (`useNativeKeyDown`).
 */
export function ChatBody({ shown, actions, scrollRef, fieldRef, roomy = false }: ChatBodyProps) {
  const root = useRef<HTMLDivElement>(null);
  useNativeKeyDown(root, (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    (document.activeElement as HTMLElement | null)?.blur();
    actions.leave?.();
  });
  return (
    <div ref={root} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {talks(shown.link) ? (
        <>
          <Conversation shown={shown} actions={actions} scrollRef={scrollRef} roomy={roomy} />
          <div className={cn("shrink-0", roomy ? "px-6 pb-4" : "px-2 pb-2")}>
            <div className={cn(COLUMN, "flex flex-col gap-2")}>
              <PinnedApproval approvals={shown.approvals} answer={actions.answer} />
              <QueueList queued={shown.queued} steers={shown.phase === "running"} queue={actions.queue} />
              <ChatComposer
                name={shown.name}
                phase={shown.phase}
                draft={shown.draft}
                model={shown.model}
                setDraft={actions.setDraft}
                send={actions.send}
                stop={actions.stop}
                setModel={actions.setModel}
                leave={actions.leave}
                waits={shown.approvals.length > 0}
                online={shown.link.state === "ready"}
                fieldRef={fieldRef}
              />
            </div>
          </div>
        </>
      ) : (
        <ChatLinkPane link={shown.link} retry={actions.retry} />
      )}
    </div>
  );
}

function Conversation({ shown, actions, scrollRef, roomy }: Required<Pick<ChatBodyProps, "shown" | "actions" | "roomy">> & Pick<ChatBodyProps, "scrollRef">) {
  const t = useMessages(chatMessages);
  const own = useRef<HTMLDivElement>(null);
  const box = scrollRef ?? own;
  const atBottom = useRef(true);
  const [away, setAway] = useState(false);
  const { rows, errors, phase } = shown;
  useLayoutEffect(() => {
    if (box.current && atBottom.current) box.current.scrollTop = box.current.scrollHeight;
  }, [rows, errors, phase, box]);
  const toLatest = () => {
    atBottom.current = true;
    setAway(false);
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={box}
        role="log"
        aria-label={t.conversation(shown.name)}
        tabIndex={0}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          atBottom.current = scrollHeight - scrollTop - clientHeight < NEAR_BOTTOM_PX;
          setAway(!atBottom.current);
        }}
        className={cn("min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset", roomy ? "px-6 py-5" : "px-3 py-3")}
      >
        {rows.length === 0 && errors.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
            <p className="text-(length:--text-ui) font-medium text-dp-text">{t.empty}</p>
            <p className="max-w-72 text-(length:--text-ui) leading-5 text-dp-text-2">{t.emptyHint}</p>
          </div>
        ) : (
          <div className={COLUMN}>
            <ChatFeed rows={rows} outcomeOf={shown.outcomeOf} stepFailed={shown.stepFailed} openStep={actions.openStep} sendAgain={actions.sendAgain} discard={actions.discard} />
            {phase === "failed" && <p className="mt-3 text-xs text-dp-danger">{t.runFailed}</p>}
            {errors.map((error, i) => (
              <p key={i} role="alert" className="mt-2 text-xs break-words text-dp-danger">
                {error}
              </p>
            ))}
          </div>
        )}
      </div>
      {away && (
        // It lies over the words: the pane's solid ground, where a surface's tint would let them through.
        <Button type="button" size="xs" variant="outline" className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-(--dp-sticky-ground) hover:bg-(--dp-sticky-ground)" onClick={toLatest}>
          <ArrowDown aria-hidden />
          {t.latest}
        </Button>
      )}
    </div>
  );
}
