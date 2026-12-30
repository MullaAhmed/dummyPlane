import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { TextFiles } from "@/openui/plainParts";
import { WithoutLine } from "@/nodes/without/WithoutLine";
import { ApprovalCard } from "./ApprovalCard";
import { ArchivedBar } from "./ArchivedBar";
import { AskedInTextCard } from "./AskedInTextCard";
import { BlockedCard } from "./BlockedCard";
import { useBlocks, useUndrawn } from "./blocks";
import { ChatComposer } from "./ChatComposer";
import { ChatFeed } from "./ChatFeed";
import { ErrorWords, FailureBox } from "./ErrorWords";
import { ChatLinkPane, starts, talks } from "./ChatLinkPane";
import { chatMessages } from "./messages";
import { plainError } from "./plainError";
import { PlanReadyCard } from "./PlanReadyCard";
import { QuestionCard } from "./QuestionCard";
import { RefusalCard } from "./RefusalCard";
import { QueueList } from "./QueueList";
import { SecretCard } from "./SecretCard";
import type { ChatActions, ChatShown } from "./shown";
import { ChatFolder } from "./stepWords";

/** The message field, drawn again when what it shows changes, not at each step the agent takes above it. */
const Composer = memo(ChatComposer);

/** The bottom of the conversation is in sight: new words keep it there, while one reading higher up is left alone. */
const NEAR_BOTTOM_PX = 48;

/** This near the top of what is here, the older turns are read. */
const NEAR_TOP_PX = 400;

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
  /** Its permissions are picked in the card's foot (`ChatFoot`), not under the field. */
  modeInFoot?: boolean;
  /** Its goal is asked for elsewhere (a Fleet's panel): while the chat holds nothing, no field, only its choices. */
  fieldFolded?: boolean;
}

/**
 * A chat, whole: its conversation, then, under it and out of its scroll, what asks for an answer, what waits its turn
 * and the message field. The canvas's card and the chat view both draw this. No key typed in it climbs past it: on the
 * canvas Excalidraw would nudge, delete or undo with it (`useNativeKeyDown`).
 */
export function ChatBody({ shown, actions, scrollRef, fieldRef, roomy = false, modeInFoot = false, fieldFolded = false }: ChatBodyProps) {
  const root = useRef<HTMLDivElement>(null);
  const write = useCallback(() => root.current?.querySelector<HTMLElement>("[data-chat-field]")?.focus(), []);
  useNativeKeyDown(root, (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    (document.activeElement as HTMLElement | null)?.blur();
    actions.leave?.();
  });
  const up = talks(shown.link);
  const starting = starts(shown.link);
  // Its conversation stays; what asks, what waits and the field give way to the one press that takes it out.
  const archived = up && shown.archived === true;
  const pane = <ChatLinkPane link={shown.link} retry={actions.retry} close={actions.close} />;
  // `data-node-chrome` below: on a canvas card that is not the active one, those controls still take the first press,
  // as its header's do (canvas/liveControls.ts). The conversation stays the canvas's.
  // Before it can talk its field stands there all the same: what is sent meanwhile is in the conversation, and waits.
  const said = up || shown.rows.length > 0;
  // Anything already said, waiting or written keeps the field: folded, it could be neither answered nor sent.
  const folded = fieldFolded && shown.rows.length === 0 && shown.queued.length === 0 && shown.files.length === 0 && shown.draft === "";
  const { openFile } = actions;
  const files = useMemo(() => (openFile && shown.folder ? { folder: shown.folder, open: openFile } : null), [openFile, shown.folder]);
  return (
    <TextFiles value={files}>
    {/* Its height is what the cards that ask and the field measure themselves by (`cqh`): in a low card their long parts
    // scroll sooner. Nothing in it is ever drawn past it, over the card's foot. */}
    <div ref={root} data-chat-height="" className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-clip [container-type:size]">
      {shown.link.state !== "gone" ? (
        <>
          {said ? (
            <Conversation
              name={shown.name}
              folder={shown.folder}
              rows={shown.rows}
              more={shown.more}
              words={shown.words}
              phase={shown.phase}
              errors={shown.errors}
              outcomeOf={shown.outcomeOf}
              stepFailed={shown.stepFailed}
              canGoBack={shown.canGoBack}
              turnLines={shown.turnLines}
              mode={shown.mode}
              // A sub-agent's request leaves the chat's own agent at work.
              waits={shown.approvals.some((one) => !one.from) || shown.questions.some((one) => !one.from) || shown.secrets.length > 0}
              asked={shown.refusal ? undefined : shown.approvals[0]?.id}
              actions={actions}
              scrollRef={scrollRef}
              roomy={roomy}
              folded={folded}
            />
          ) : (
            <div data-node-chrome="" className="flex min-h-0 flex-1 flex-col">{pane}</div>
          )}
          {/* Never taller than the card: the conversation gives way first, then what asks and waits scrolls, then a long
              draft and its files do (`ChatComposer`). With no room for one line of it, the field goes; in a low card it goes while
              find is open too (`./find`), which takes the keyboard and the room: what asks keeps its buttons in sight. */}
          <div className={cn("flex max-h-full min-h-0 shrink-0 flex-col", roomy ? "px-6 pb-4" : "px-2 pb-2")}>
            <div data-node-chrome="" data-chat-asks="" className={cn(COLUMN, "flex min-h-0 flex-col gap-2 overflow-y-auto not-empty:pb-2")}>
              {/* What cannot reach the engine gives way too, and scrolls: it never lies over what asks. */}
              {!up && said && <div className="min-h-0 overflow-y-auto">{pane}</div>}
              {shown.without && <WithoutLine without={shown.without} className="px-1" />}
              {archived && <ArchivedBar press={() => actions.unarchive?.()} />}
              {!archived && <Asks refusal={shown.refusal} approvals={shown.approvals} questions={shown.questions} secrets={shown.secrets} blocked={shown.blocked} plan={shown.plan} mode={shown.mode} asks={shown.asks} write={write} actions={actions} />}
              {!archived && <QueueList queued={shown.queued} steers={shown.phase === "running"} queue={actions.queue} />}
            </div>
            {!archived && (
              <div data-node-chrome="" className={cn(COLUMN, "shrink-0 [@container(max-height:5rem)]:hidden in-data-finding:[@container(max-height:15rem)]:hidden")}>
                <Composer
                  name={shown.name}
                  phase={shown.phase}
                  draft={shown.draft}
                  files={shown.files}
                  elsewhere={shown.elsewhere}
                  model={shown.model}
                  effort={shown.effort}
                  fast={shown.fast}
                  ultracode={shown.ultracode}
                  thinking={shown.thinking}
                  contextWindow={shown.contextWindow}
                  mode={shown.mode}
                  nextMode={shown.nextMode}
                  threadMode={shown.threadMode}
                  setDraft={actions.setDraft}
                  send={actions.send}
                  attach={actions.attach}
                  pasted={actions.pasted}
                  commands={actions.commands}
                  findFiles={actions.findFiles}
                  retryFile={actions.retryFile}
                  removeFile={actions.removeFile}
                  stop={actions.stop}
                  setModel={actions.setModel}
                  setEffort={actions.setEffort}
                  setSwitch={actions.setSwitch}
                  setMode={actions.setMode}
                  leave={actions.leave}
                  modeInFoot={modeInFoot}
                  folded={folded}
                  denies={shown.approvals.length > 0}
                  online={shown.link.state === "ready"}
                  starting={starting}
                  stopped={!up && !starting}
                  fieldRef={fieldRef}
                />
              </div>
            )}
          </div>
        </>
      ) : (
        pane
      )}
    </div>
    </TextFiles>
  );
}

/** What waits on the person, one card at a time, the oldest of each kind first: leave to go on, then questions, then secrets, then what it reported blocked on, then the plan it proposed, then what its last reply asks. */
const Asks = memo(function Asks({ refusal, approvals, questions, secrets, blocked, plan, mode, asks, write, actions }: Pick<ChatShown, "refusal" | "approvals" | "questions" | "secrets" | "blocked" | "plan" | "mode" | "asks"> & Pick<ChatBodyProps, "actions"> & { write: () => void }) {
  const more = approvals.length + questions.length + secrets.length - 1;
  // First: nothing else can be asked of a chat that does not run.
  if (refusal) return <RefusalCard refusal={refusal} goOnWithout={actions.goOnWithout} tryAgain={actions.tryPicksAgain} />;
  if (approvals[0]) return <ApprovalCard key={approvals[0].id} approval={approvals[0]} more={more} answer={actions.answer} />;
  if (questions[0]) return <QuestionCard key={questions[0].requestId} ask={questions[0]} more={more} answer={actions.answerQuestion} dismiss={actions.dismissQuestion} />;
  if (secrets[0]) return <SecretCard key={secrets[0].id} request={secrets[0]} more={more} send={actions.sendSecret} />;
  if (blocked) return <BlockedCard blocked={blocked} write={write} />;
  if (plan && actions.goAhead) return <PlanReadyCard key={plan} plan={plan} mode={mode} write={write} goAhead={actions.goAhead} />;
  if (asks) return <AskedInTextCard key={asks.part} asked={asks} write={write} say={actions.say} putAside={actions.putAside} />;
  return null;
});

type ConversationProps = Pick<ChatShown, "name" | "folder" | "rows" | "more" | "words" | "phase" | "errors" | "outcomeOf" | "stepFailed" | "canGoBack" | "turnLines" | "mode"> & { asked?: string; waits: boolean } & Required<Pick<ChatBodyProps, "actions" | "roomy">> & Pick<ChatBodyProps, "scrollRef"> & { folded: boolean };

/** The conversation in its scroll. It takes what it draws one by one, not the chat whole: a letter typed in the field draws none of it again. */
const Conversation = memo(function Conversation({ name, folder, rows, more = false, words, phase, errors, outcomeOf, stepFailed, canGoBack, turnLines, mode, asked, waits, actions, scrollRef, roomy, folded }: ConversationProps) {
  const t = useMessages(chatMessages);
  const own = useRef<HTMLDivElement>(null);
  const box = scrollRef ?? own;
  /** The reader is at the end, and stays there as more comes. */
  const atBottom = useRef(true);
  /** Something in the list was pressed: what it opens grows in place, once, and only that. */
  const pressed = useRef(false);
  const [away, setAway] = useState(false);
  const inner = useRef<HTMLDivElement>(null);
  const blocks = useBlocks(rows);
  const undrawn = useUndrawn(blocks.length);
  // A card panned out of view has no size, and is not laid out: at 0 px it would read as at its bottom, and whoever was
  // reading further up would find themselves there when it comes back. It is looked at again once it is seen.
  const seen = () => box.current !== null && box.current.checkVisibility?.() !== false;
  const stay = () => {
    if (!box.current || !atBottom.current || pressed.current || !seen()) return;
    box.current.scrollTop = box.current.scrollHeight;
    // Where that is, as the browser has it: `onScroll` tells the reader's own way up from it.
    place.current.top = box.current.scrollTop;
  };
  /** Where the reader is: the first row here, and how far under it they look. Older turns that come above it move neither. */
  const place = useRef({ first: "", top: 0, height: 0 });
  const look = (scrolled: boolean) => {
    if (!box.current || !seen()) return;
    const { scrollHeight, scrollTop, clientHeight } = box.current;
    const under = scrollHeight - scrollTop - clientHeight;
    const near = under < NEAR_BOTTOM_PX;
    if (scrolled) {
      // Words come between a scroll to the end and the event that tells of it: the end is then far below, and nobody
      // moved. Only a list that went up was scrolled up, by however little.
      const wentUp = scrollTop < place.current.top - 1 && under > 1;
      atBottom.current = !wentUp && (near || atBottom.current);
      pressed.current = false;
    } else if (pressed.current) {
      atBottom.current &&= near;
      pressed.current = false;
    }
    place.current = { ...place.current, top: scrollTop, height: scrollHeight };
    if (scrolled && !near) stay();
    setAway(!atBottom.current && !near);
    if (more && undrawn === 0 && !atBottom.current && scrollTop < NEAR_TOP_PX) actions.earlier?.();
  };
  const first = rows[0]?.id ?? "";
  // What the person sent last, on its way: they are taken to it once, from wherever they were reading.
  const mine = useMemo(() => rows.findLast((row) => row.kind === "message" && row.entry.pending === true && !row.entry.by)?.id, [rows]);
  const wentTo = useRef(mine);
  useLayoutEffect(() => {
    const { first: was, top, height } = place.current;
    const older = was !== "" && was !== first && rows.some((row) => row.id === was);
    // The height was read at the last scroll or change of size (`look`): nothing is measured for a row that only came last.
    if (box.current && older && !atBottom.current && seen()) box.current.scrollTop = top + box.current.scrollHeight - height;
    place.current = { ...place.current, first };
    if (mine !== undefined && mine !== wentTo.current) {
      wentTo.current = mine;
      toLatest();
    } else stay();
  }, [rows, first, mine, undrawn, errors, phase, box]);
  // Opened empty, the list itself comes with the first row: watched from then on.
  // The engine said why, as the last line of the conversation: "The run failed" under it would say less, again.
  const last = rows.at(-1);
  const failed = phase === "failed" && !(last?.kind === "notice" && last.entry.type === "error");
  const listed = rows.length > 0 || errors.length > 0;
  // Its height changes without a new row too: words that stream in, a font that came, a card that opened over the field,
  // a field that grew.
  useEffect(() => {
    if (!box.current || !inner.current || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => {
      stay();
      look(false);
    });
    watch.observe(box.current);
    watch.observe(inner.current);
    return () => watch.disconnect();
  }, [box, listed]);
  const toLatest = () => {
    atBottom.current = true;
    pressed.current = false;
    setAway(false);
    stay();
  };
  return (
    // Its own padding keeps the list from shrinking to nothing: what is left of it is cut here, not drawn over the field.
    <div className="relative flex min-h-0 flex-1 flex-col overflow-clip">
      <div
        ref={box}
        role="log"
        // What was said before and is still coming in is no news to read out.
        aria-live={undrawn > 0 ? "off" : undefined}
        aria-label={t.conversation(name)}
        tabIndex={0}
        onScroll={() => look(true)}
        // What a press opens grows under the pointer: the list stays where it is, not at its bottom.
        onClickCapture={() => (pressed.current = true)}
        className={cn("group/log min-h-0 flex-1 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset", roomy ? "px-6 py-5" : "px-3 py-3")}
      >
        {!listed ? (
          folded ? null : (
          <div className="flex h-full flex-col items-center justify-center gap-1 px-4 text-center">
            <p className="text-(length:--text-ui) font-medium text-dp-text">{t.empty}</p>
            <p className="max-w-72 text-(length:--text-ui) leading-5 text-dp-text-2">{t.emptyHint[mode]}</p>
          </div>
          )
        ) : (
          <div ref={inner} className={COLUMN}>
            {/* Read by themselves when one scrolls up to them; the button is the keyboard's way, and says there is more. */}
            {more && (
              <div data-node-chrome="" data-chat-earlier="" className="flex justify-center pb-3">
                <Button type="button" size="xs" variant="ghost" onClick={() => actions.earlier?.()}>
                  {t.earlier}
                </Button>
              </div>
            )}
            <ChatFolder value={folder ?? ""}>
              <ChatFeed
                blocks={blocks}
                undrawn={undrawn}
                asked={asked}
                waits={waits}
                words={words}
                outcomeOf={outcomeOf}
                stepFailed={stepFailed}
                canGoBack={canGoBack}
                turnLines={turnLines}
                openTurn={actions.openTurn}
                openStep={actions.openStep}
                sendAgain={actions.sendAgain}
                discard={actions.discard}
                goBack={actions.goBack}
                filesBack={actions.filesBack}
              />
            </ChatFolder>
            {(failed || errors.length > 0) && (
              <FailureBox className="mt-3" close={errors.length > 0 ? actions.clearErrors : undefined}>
                {failed && <p className="font-medium text-dp-danger">{errors.some(plainError) ? t.runStopped : t.runFailed}</p>}
                {errors.map((error, i) => (
                  <div key={i} role="alert">
                    <ErrorWords error={error} />
                  </div>
                ))}
              </FailureBox>
            )}
          </div>
        )}
      </div>
      {away && (
        // In a strip of its own under the list: it never lies over a line of the conversation.
        <div data-node-chrome="" data-chat-latest="" className="flex h-8 shrink-0 items-center justify-center">
          <Button type="button" size="xs" variant="outline" className="bg-(--dp-sticky-ground) hover:bg-(--dp-sticky-ground)" onClick={toLatest}>
            <ArrowDown aria-hidden />
            {t.latest}
          </Button>
        </div>
      )}
    </div>
  );
});
