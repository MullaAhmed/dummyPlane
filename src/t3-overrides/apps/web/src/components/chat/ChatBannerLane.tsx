// dummyPlane override of apps/web/src/components/chat/ChatBannerLane.tsx: the page's own banners, then dummyPlane's slot for
// what the person must see in the thread itself: what waits on them in dummyPlane (the Library's question, a setup to
// approve), and that a thread an agent in terminal view writes is read only (its composer off, and Back to chat view for
// a chat in terminal view). With neither there is no slot: who the agent is, its state, its work and Show on canvas stand
// in the app's own bar over the page (src/chat/side/SideBar.tsx).
// Here too, as they belong to the thread: the card of a question its last reply ends on (`DpAskedCard`, which the
// ChatComposer.tsx patch places over the field), the end of the page's error banner once what it said is over (`useErrorOver`), and none for what a row says (`useErrorOnce`).
// And why a change to a waiting message was not saved (`DpEditSaid`, which the ChatComposer.tsx patch places too).
// And what waits for the person's yes, over the message field (`DpApprovalDock`, which the MessagesTimeline.tsx patch places).
// What it shows comes from the app over the bridge (t3/bridge.ts). The slot stays: it stands in the banner lane's own
// insets (clear of the details card) and the timeline keeps its height free at the top, so it covers no message.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { CircleAlertIcon, ListChecksIcon, LockIcon, MessageCircleQuestionIcon, MoonIcon, OctagonPauseIcon, ShieldCheckIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ModelSelection, PreviewSessionSnapshot, RuntimeMode, ScopedThreadRef } from "@t3tools/contracts";
import type { PreviewStreamControl } from "@t3tools/client-runtime/preview/server-browser-stream";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own sleep rule (src/engine/browser/sleepRule.ts).
import { createTabSleep, type Watch } from "dp:sleep";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own rule of when a press answers (src/lib/answerHold.ts).
import { holdAnswers } from "dp:answers";
import { ChatBannerLane as Upstream } from "t3-upstream:apps/web/src/components/chat/ChatBannerLane.tsx";
import ChatMarkdown from "~/components/ChatMarkdown";
import { ComposerBanner } from "~/components/chat/ComposerBanner";
import { TimelinePendingApprovalRow } from "~/components/chat/TimelinePendingApprovalRow";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { closePreviewSession } from "~/components/preview/closePreviewSession";
import { useClosedViewStore } from "~/closedViewStore";
import { cn } from "~/lib/utils";
import { readThreadPreviewState } from "~/previewStateStore";
import { reopenClosedView } from "~/reopenClosedView";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { refreshArchivedThreadsForEnvironment } from "~/lib/archivedThreadsState";
import { useQuietThreadProjection, useQuietThreadShell, useTimelineVisibleTurnItems } from "~/state/entities";
import { previewEnvironment } from "~/state/preview";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import type { PendingApproval } from "~/session-logic";

type Agent = {
  waiting?: string;
  readOnly?: string;
  back?: { label: string; why: string | null };
};
type Asked = {
  ask: { key: string; part: string; yesOrNo: boolean };
  words: { title: string; yes: string; no: string; write: string; aside: string };
  failed: { why: string } | null;
};
type Blocked = { title: string; what: string; note: string; write: string };
type Standing = { threadId: string; run: string | null; approval: boolean; question: string | null };
type Mode = "plan" | "asks" | "edits" | "auto";
type ModeShown = { value: Mode; now: Mode; options: { mode: Mode; label: string; description: string; disabledReason?: string }[] };
type Bridge = {
  modeOf?: (threadId: string) => ModeShown | null;
  pickMode?: (threadId: string, mode: string) => Promise<string | null>;
  newMode?: (project: string | null) => RuntimeMode;
  heldTo?: (picked: string | null, most: string) => RuntimeMode;
  newModeOptions?: <T extends { mode: string; disabledReason?: string }>(options: readonly T[], most: string) => readonly T[];
  newModel?: (project: string | null) => ModelSelection | null;
  asStarted?: (selection: ModelSelection) => ModelSelection;
  draftMode?: (mode: string, interaction: string | undefined) => RuntimeMode;
  mountOutput?: (place: string, title: string, at: HTMLElement) => () => void;
  asked?: (threadId: string, version: number) => Asked | null;
  blocked?: (threadId: string, version: number) => Blocked | null;
  answerAsked?: (threadId: string, key: string, answer: "yes" | "no" | "aside") => void;
  planAsked?: (threadId: string, version: number) => Planned | null;
  goAhead?: (threadId: string, key: string, mode: string) => void;
  errorInRows?: (rows: readonly object[], error: string) => boolean;
  errorOver?: (was: Standing, now: Standing) => boolean;
  framed: boolean;
  agent: (threadId: string) => Agent | undefined;
  subscribe: (listener: () => void) => () => void;
  version: () => number;
  showOnCanvas: (threadId: string) => void;
  backToChat?: (threadId: string) => void;
  guardedThread?: (requestId: string) => string | undefined;
  watchGuardSlot?: (slot: HTMLElement, threadId: string) => () => void;
  guardCard?: (threadId: string) => { height: number; shown: boolean } | null;
  archivedWords?: () => { word: string; takeOut: string; failed: string };
};

const bridge = (): Bridge | undefined => (window as unknown as { __dpBridge?: Bridge }).__dpBridge;
const none = () => () => undefined;
const zero = () => 0;

/** The shield for every mode, as the card wears it (src/chat/ModeChoice.tsx): the word says which. */
const MODE_ICON = ShieldCheckIcon;
const modesDrawn = new WeakMap<ModeShown, { mode: Mode; options: object[] }>();

/**
 * What the composer's permissions show for a chat with a card (the ChatComposer.tsx patch): the app's modes, in the card's
 * words, in place of the page's own.
 */
export function useDpMode(threadId: string) {
  const b = bridge();
  const shown = useSyncExternalStore(b?.subscribe ?? none, () => b?.modeOf?.(threadId) ?? null);
  if (!shown) return null;
  let drawn = modesDrawn.get(shown);
  if (!drawn) {
    drawn = { mode: shown.value, options: shown.options.map((one) => ({ ...one, icon: MODE_ICON, nowIcon: MODE_ICON })) };
    modesDrawn.set(shown, drawn);
  }
  return drawn;
}

/** Whether the app's own band says the engine is out of reach (the useSystemComposerBanners.tsx patch). */
export const useDpEngineSaid = () => useSyncExternalStore(bridge()?.subscribe ?? none, () => bridge()?.engineSaid?.() ?? false);
export const dpRetryEngine = () => bridge()?.retryEngine?.();
/** What a new chat of project `project` starts in, and the most it may (the ChatView.tsx patch): null outside dummyPlane. */
export function useDpNewMode(project: string | null): RuntimeMode | null {
  const b = bridge();
  return useSyncExternalStore(b?.subscribe ?? none, () => b?.newMode?.(project) ?? null);
}
/** The mode it runs in with `picked`, and the modes offered for it: what would not run is greyed, never dropped unsaid. */
export const dpHeldTo = (picked: RuntimeMode | null, most: RuntimeMode): RuntimeMode => bridge()?.heldTo?.(picked, most) ?? most;
export const dpNewModeOptions = <T extends { mode: string; disabledReason?: string }>(options: readonly T[], most: RuntimeMode | null | undefined): readonly T[] =>
  ((most && bridge()?.newModeOptions?.(options, most)) || options).map((one) => (one.mode === "plan" ? { ...one, icon: MODE_ICONS.plan } : one));
/** What the picker of a chat not started yet says is picked (the ChatComposer.tsx patch): Plan only too. */
export const dpDraftMode = (mode: RuntimeMode, most: RuntimeMode | null | undefined, interaction: string | undefined): RuntimeMode => (most && bridge()?.draftMode?.(mode, interaction)) || mode;

/** The model and effort a new chat of project `project` starts on (the ChatView.tsx patch): null outside dummyPlane, and until the app said. */
export function useDpNewModel(project: string | null): ModelSelection | null {
  const b = bridge();
  return useSyncExternalStore(b?.subscribe ?? none, () => b?.newModel?.(project) ?? null);
}
/** `selection`, shown for a chat nobody picked it for (the useComposerSend.ts patch): the app starts it on its own. */
export const dpAsStarted = (selection: ModelSelection): ModelSelection => bridge()?.asStarted?.(selection) ?? selection;

/** A mode picked for a thread the engine has (the useComposerSelection.ts patch): the app sets it, as its card would. */
export function dpPickMode(threadId: string, mode: string) {
  void bridge()
    ?.pickMode?.(threadId, mode)
    .then((why) => why && toastManager.add({ type: "error", title: why }));
}

/**
 * An agent's output where it was shown (the TimelineAssistantRows.tsx patch): an empty element the bridge puts it in
 * (`t3/outputs.ts`), which the page draws nothing into.
 */
export function DpOutput({ place, title }: { place: string; title: string }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (at.current ? bridge()?.mountOutput?.(place, title, at.current) : undefined), [place, title]);
  return <div ref={at} className="min-w-0 px-1" data-dp-output-row="" />;
}

/** The room the lane takes while the slot is in it, kept free at the top of the timeline (`--dp-slot-reserve`). */
const RESERVE = "--dp-slot-reserve";
if (typeof document !== "undefined" && !document.getElementById("dp-slot-reserve")) {
  const style = document.createElement("style");
  style.id = "dp-slot-reserve";
  // The page's lane stands in ours, above the slot: each at the top by itself, the slot lay over the page's error and its close button.
  style.textContent = `[data-chat-canvas] .messages-timeline-scroll { padding-top: var(${RESERVE}, 0px); } [data-dp-lane] > .chat-banner-lane { position: static; }`;
  document.head.append(style);
}

function useReserve(element: HTMLElement | null) {
  useEffect(() => {
    const lane = element?.parentElement;
    if (!lane) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty(RESERVE, `${Math.ceil(lane.getBoundingClientRect().height) + 4}px`));
    observer.observe(lane);
    return () => {
      observer.disconnect();
      root.style.removeProperty(RESERVE);
    };
  }, [element]);
}

/** The composer off while the thread is read only (an agent in terminal view writes it): seen dimmed, never focused. */
const COMPOSER = 'form[data-chat-composer-form="true"]';
if (typeof document !== "undefined" && !document.getElementById("dp-composer-off")) {
  const style = document.createElement("style");
  style.id = "dp-composer-off";
  style.textContent = `.dp-composer-off ${COMPOSER} { pointer-events: none; opacity: 0.45; }`;
  document.head.append(style);
}

function useComposerOff(off: boolean) {
  useEffect(() => {
    if (!off) return;
    const root = document.documentElement;
    const hold = () => document.querySelectorAll<HTMLElement>(COMPOSER).forEach((form) => (form.inert = true));
    root.classList.add("dp-composer-off");
    hold();
    // The page draws its composer again as the thread changes: each new one is held too.
    const observer = new MutationObserver(hold);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      root.classList.remove("dp-composer-off");
      document.querySelectorAll<HTMLElement>(COMPOSER).forEach((form) => (form.inert = false));
    };
  }, [off]);
}

/** Without the app (a page not tied to it yet), the same words. */
const ARCHIVED = { word: "Archived", takeOut: "Restore from the archive", failed: "The chat was not restored from the archive" };

/** A button in one of these bars: the app's 28 px one, with its corners and its 13 px (src/components/ui/button.tsx "sm"). */
const BAR_BUTTON = "inline-flex h-7 cursor-pointer items-center rounded-lg px-2.5 dp-text-ui font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Over an archived chat's conversation, in a browser too: it is read only, and one press takes it out. The app puts its card back (src/engine/archivedCards.ts). */
function ArchivedSlot({ threadRef }: { threadRef: ScopedThreadRef }) {
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [going, setGoing] = useState(false);
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const archived = (useQuietThreadProjection(threadRef)?.projection.thread.archivedAt ?? null) !== null;
  useReserve(archived ? element : null);
  useComposerOff(archived);
  if (!archived) return null;
  const words = b?.archivedWords?.() ?? ARCHIVED;
  const takeOut = async () => {
    setGoing(true);
    const done = await unarchive({ environmentId: threadRef.environmentId, input: { threadId: threadRef.threadId } });
    setGoing(false);
    if (done._tag === "Failure") toastManager.add({ type: "error", title: words.failed });
    else refreshArchivedThreadsForEnvironment(threadRef.environmentId);
  };
  return (
    <div
      ref={setElement}
      data-dp-archived=""
      role="status"
      className="pointer-events-auto mx-auto mt-2 flex w-fit max-w-[min(var(--chat-content-max-width),calc(100%-1.5rem))] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
    >
      <span className="font-medium text-foreground">{words.word}</span>
      <button
        type="button"
        disabled={going}
        className={cn(BAR_BUTTON, "bg-primary text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50")}
        onClick={() => void takeOut()}
      >
        {words.takeOut}
      </button>
    </div>
  );
}

function AgentSlot({ threadId }: { threadId: string }) {
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const agent = b?.agent(threadId);
  const shown = !!b?.framed && !!agent && !!(agent.waiting || agent.readOnly || agent.back);
  useReserve(shown ? element : null);
  useComposerOff(shown && !!agent?.readOnly);
  if (!b || !shown || !agent) return null;
  return (
    <div
      ref={setElement}
      data-dp-agent=""
      className="pointer-events-auto mx-auto mt-2 flex w-fit max-w-[min(var(--chat-content-max-width),calc(100%-1.5rem))] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
    >
      {/* What waits on the person is answered on its card (the guard's yes is not given from here): one press goes there. */}
      {agent.waiting && (
        <button
          type="button"
          data-dp-answer=""
          title="Answer it on its card in dummyPlane"
          className={cn(BAR_BUTTON, "text-warning hover:bg-accent")}
          onClick={() => b.showOnCanvas(threadId)}
        >
          {agent.waiting} · Answer on its card
        </button>
      )}
      {agent.readOnly && <span className="font-medium text-foreground">{agent.readOnly}</span>}
      {agent.back && b.backToChat && (
        <button
          type="button"
          data-dp-back=""
          aria-disabled={agent.back.why ? true : undefined}
          title={agent.back.why ?? undefined}
          className={cn(BAR_BUTTON, "bg-primary text-primary-foreground hover:bg-primary/90 aria-disabled:cursor-not-allowed aria-disabled:opacity-50")}
          onClick={() => (agent.back?.why ? undefined : b.backToChat?.(threadId))}
        >
          {agent.back.label}
        </button>
      )}
    </div>
  );
}

/** The composer's own field, for "Write an answer". */
const focusField = (from: HTMLElement) => from.closest("form")?.querySelector<HTMLElement>('[data-testid="composer-editor"]')?.focus();

/**
 * A question the agent only wrote at the end of its reply, over the field as the canvas card shows it
 * (src/chat/AskedInTextCard.tsx): Yes and No when one of them answers it whole, the field, or no answer needed. The app
 * tells what is asked and does what is pressed, so both views say the same.
 */
export function DpAskedCard({ threadRef }: { threadRef: ScopedThreadRef }) {
  const b = bridge();
  const version = useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const asked = b?.framed ? b.asked?.(threadRef.threadId, version) : null;
  const blocked = b?.framed && !asked ? (b.blocked?.(threadRef.threadId, version) ?? null) : null;
  if (blocked) return <BlockedCard blocked={blocked} threadRef={threadRef} />;
  const planned = b?.framed && !asked ? (b.planAsked?.(threadRef.threadId, version) ?? null) : null;
  if (planned) return <PlanCard key={planned.plan.key} planned={planned} goAhead={(mode) => b?.goAhead?.(threadRef.threadId, planned.plan.key, mode)} />;
  if (!b || !asked) return null;
  return <AskedCard key={asked.ask.key} asked={asked} threadRef={threadRef} answer={(answer) => b.answerAsked?.(threadRef.threadId, asked.ask.key, answer)} />;
}

type Planned = { plan: { key: string; title: string; how: string; write: string; sending: string; go: { mode: string; label: string; hint?: string }[] }; failed: { why: string } | null };

/**
 * The answer to a plan the agent proposed, which stands whole in the conversation above, as the chat card's
 * (src/chat/PlanReadyCard.tsx): the field to change it, and a button for each permission it may go ahead with.
 */
function PlanCard({ planned: { plan, failed }, goAhead }: { planned: Planned; goAhead: (mode: string) => void }) {
  // Pressed, the card goes as the turn starts; when the yes did not go, its buttons open again and it says why.
  const [pressed, setPressed] = useState<{ failed: Planned["failed"] } | null>(null);
  const sending = pressed !== null && pressed.failed === failed;
  // It comes under a pointer that pressed something else: its answers wait until it can have been read.
  const answers = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => (answers.current ? holdAnswers(answers.current) : undefined), []);
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="warning" role="group" aria-label={plan.title} data-dp-plan="">
        <ComposerBanner.Row>
          <ComposerBanner.Icon className="text-warning">
            <ListChecksIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="font-medium text-warning-foreground">{plan.title}</ComposerBanner.Content>
        </ComposerBanner.Row>
        <ComposerBanner.Body className="pe-4 pb-1 text-muted-foreground text-xs">{plan.how}</ComposerBanner.Body>
        {failed && !sending ? (
          <ComposerBanner.Body role="alert" className="pe-4 pb-1 text-destructive wrap-anywhere">
            {failed.why}
          </ComposerBanner.Body>
        ) : null}
        <ComposerBanner.Body className="flex flex-wrap items-center justify-end gap-2 pe-1 pt-1 pb-1">
          {sending ? <span className="me-auto text-muted-foreground text-xs">{plan.sending}</span> : null}
          <span ref={answers} className="contents">
            <Button type="button" size="sm" variant="outline" data-answer-instant="" disabled={sending} onClick={(event) => focusField(event.currentTarget)}>
              {plan.write}
            </Button>
            {plan.go.map((choice, at) => (
              <Button
                key={choice.mode}
                type="button"
                size="sm"
                variant={at === plan.go.length - 1 ? "default" : "outline"}
                title={choice.hint}
                disabled={sending}
                onClick={() => {
                  setPressed({ failed });
                  goAhead(choice.mode);
                }}
              >
                {choice.label}
              </Button>
            ))}
          </span>
        </ComposerBanner.Body>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/** Why a change to a waiting message is not saved, by thread. */
const editsSaid = new Map<string, string>();
const editsHeard = new Set<() => void>();
const hearEdits = (heard: () => void) => {
  editsHeard.add(heard);
  return () => void editsHeard.delete(heard);
};

/** Says why the change open in `threadId` is not saved; null: nothing to say any more. */
export function dpEditSaid(threadId: string, why: string | null) {
  if ((editsSaid.get(threadId) ?? null) === why) return;
  if (why === null) editsSaid.delete(threadId);
  else editsSaid.set(threadId, why);
  for (const heard of editsHeard) heard();
}

/** That, over the field that holds the change, beside the check that was pressed: the page says its errors at the top of the window. */
export function DpEditSaid({ threadId }: { threadId: string }) {
  const why = useSyncExternalStore(hearEdits, () => editsSaid.get(threadId) ?? null);
  if (why === null) return null;
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="error" role="alert" data-dp-edit-said="">
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <CircleAlertIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="font-medium">Your change is not saved</ComposerBanner.Content>
        </ComposerBanner.Row>
        <ComposerBanner.Body className="pe-4 pb-1 wrap-anywhere">
          {/[.!?]$/.test(why) ? why : `${why}.`} It is still in the field.
        </ComposerBanner.Body>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/** An agent that reported it is blocked: what it needs, whole, and the way to the field, where it is answered (src/chat/BlockedCard.tsx). */
function BlockedCard({ blocked, threadRef }: { blocked: Blocked; threadRef: ScopedThreadRef }) {
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="warning" role="group" aria-label={blocked.title} data-dp-blocked="">
        <ComposerBanner.Row>
          {/* Amber, as the card's (src/chat/BlockedCard.tsx): the banner's own variant colours neither. */}
          <ComposerBanner.Icon className="text-warning">
            <OctagonPauseIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="font-medium text-warning-foreground">{blocked.title}</ComposerBanner.Content>
        </ComposerBanner.Row>
        <ComposerBanner.Scroll>
          <ComposerBanner.Body className="pe-4 pb-1 wrap-anywhere">
            <ChatMarkdown text={blocked.what} cwd={undefined} threadRef={threadRef} lineBreaks className="text-foreground/85" />
          </ComposerBanner.Body>
        </ComposerBanner.Scroll>
        <ComposerBanner.Body className="flex flex-wrap items-center gap-2 pe-4 pt-1 pb-1">
          <Button type="button" size="sm" onClick={(event) => focusField(event.currentTarget)}>
            {blocked.write}
          </Button>
          <span className="min-w-0 flex-1 basis-48 text-muted-foreground text-xs">{blocked.note}</span>
        </ComposerBanner.Body>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function AskedCard({ asked: { ask, words, failed }, threadRef, answer }: { asked: Asked; threadRef: ScopedThreadRef; answer: (answer: "yes" | "no" | "aside") => void }) {
  // Pressed, the card goes as the turn starts; when the answer did not go, its buttons open again and it says why.
  const [pressed, setPressed] = useState<{ failed: Asked["failed"] } | null>(null);
  const sending = pressed !== null && pressed.failed === failed;
  // It comes under a pointer that pressed something else: its answers wait until it can have been read.
  const answers = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => (answers.current ? holdAnswers(answers.current) : undefined), []);
  const press = (what: "yes" | "no" | "aside") => {
    setPressed({ failed });
    answer(what);
  };
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="info" role="group" aria-label={words.title} data-dp-asked="">
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <MessageCircleQuestionIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="font-medium">{words.title}</ComposerBanner.Content>
        </ComposerBanner.Row>
        <ComposerBanner.Scroll>
          <ComposerBanner.Body className="pe-4 pb-1 wrap-anywhere">
            <ChatMarkdown text={ask.part} cwd={undefined} threadRef={threadRef} lineBreaks className="text-foreground/85" />
          </ComposerBanner.Body>
        </ComposerBanner.Scroll>
        {failed && !sending ? (
          <ComposerBanner.Body role="alert" className="pe-4 pb-1 text-destructive wrap-anywhere">
            {failed.why}
          </ComposerBanner.Body>
        ) : null}
        <ComposerBanner.Body className="flex flex-wrap items-center gap-2 pe-1 pt-1 pb-1">
          <span ref={answers} className="contents">
            {ask.yesOrNo ? (
              <>
                <Button type="button" size="sm" disabled={sending} onClick={() => press("yes")}>
                  {words.yes}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={sending} onClick={() => press("no")}>
                  {words.no}
                </Button>
              </>
            ) : null}
            <Button type="button" size="sm" data-answer-instant="" variant={ask.yesOrNo ? "outline" : "default"} disabled={sending} onClick={(event) => focusField(event.currentTarget)}>
              {words.write}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="ms-auto" disabled={sending} onClick={() => press("aside")}>
              {words.aside}
            </Button>
          </span>
        </ComposerBanner.Body>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

/** The page keeps a refused command's words until they are closed: they go once the thread went on, as on the canvas card. */
function useErrorOver({ environmentId, threadId, setThreadError }: Pick<ComponentProps<typeof Upstream>, "environmentId" | "threadId" | "setThreadError">) {
  const shell = useQuietThreadShell(scopeThreadRef(environmentId, threadId));
  const run = shell?.runtime?.activeRunId ?? null;
  const approval = shell?.hasPendingApprovals === true;
  const question = shell?.hasPendingUserInput ? (shell.pendingUserInputAt ?? "waits") : null;
  const before = useRef<Standing | null>(null);
  useEffect(() => {
    const was = before.current;
    const now = { threadId, run, approval, question };
    before.current = now;
    if (was && bridge()?.errorOver?.(was, now)) setThreadError(threadId, null);
    // The page makes its setter anew at each draw: the one of the draw the thread moved in is the one to call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, run, approval, question]);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sleeping tabs. The engine's browser cannot freeze a page: a moving page costs its cores watched or not, none once its
// tab is closed. So a tab the person opened, left out of sight on a moving page for a while, sleeps by the app's own
// rule (`dp:sleep`, src/engine/browser/sleepRule.ts): closed in the engine as the page closes a tab (`closePreviewSession`,
// which keeps it in the page's closed views too), and kept in the tab strip with a sleeping mark; pressed, it opens again as
// The page reopens a closed tab (`reopenClosedView`: the same address, size, profile, zoom and colours), back in its place.
// Never a still page, one typed into, nor one an agent drives or opened; when that cannot be told (the stream never
// said who holds the tab), it does not sleep. The surface (`ServerBrowserSurface.tsx`, a
// patch) tells what it sees through `useDpSleep`, `dpSleepFrame` and `dpSleepInput`.
// ---------------------------------------------------------------------------------------------------------------------

type CloseMutation = Parameters<typeof closePreviewSession>[0]["closePreview"];
type OpenMutation = Parameters<typeof reopenClosedView>[1]["openPreview"];

/** What a tab sleeping here is woken with, and where it stood in the strip. */
const beds = new Map<string, { ref: ScopedThreadRef; snapshot: PreviewSessionSnapshot; place: number }>();
/** Tabs typed into, or driven by an agent: they never sleep. */
const kept = new Set<string>();
/** Tabs whose control the stream has told: one that never said who holds it is not known to be the person's alone. */
const told = new Set<string>();
const seen = new Map<string, Watch>();
let closeTab: CloseMutation | null = null;
const keyOf = (threadId: string, tabId: string) => `${threadId}\u0000${tabId}`;

const rule = createTabSleep(async (threadId: string, tabId: string) => {
  const bed = beds.get(keyOf(threadId, tabId));
  // Closed by the person meanwhile: nothing to put to sleep.
  if (!bed || !closeTab || !readThreadPreviewState(bed.ref).sessions[tabId]) throw new Error("gone");
  const result = await closePreviewSession({ closePreview: closeTab, snapshot: bed.snapshot, tabId, threadRef: bed.ref });
  if (result._tag === "Failure") throw new Error("the tab stays open");
});

/** A server tab's view: in sight it is watched; out of sight, a moving page of the person's sleeps a while later. */
export function useDpSleep(environmentId: EnvironmentId, threadId: string, tabId: string, visible: boolean, control: PreviewStreamControl | null) {
  closeTab = useAtomCommand(previewEnvironment.close, "preview close") as CloseMutation;
  const key = keyOf(threadId, tabId);
  if (control) told.add(key);
  if (control?.controller === "agent") kept.add(key);
  useEffect(() => {
    if (!visible) return;
    const watch = rule.watch(threadId, tabId);
    seen.set(key, watch);
    return () => {
      if (seen.get(key) === watch) seen.delete(key);
      const ref = scopeThreadRef(environmentId, threadId as ScopedThreadRef["threadId"]);
      const snapshot = readThreadPreviewState(ref).sessions[tabId];
      const url = snapshot && snapshot.navStatus._tag !== "Idle" ? snapshot.navStatus.url : "";
      const may = !!snapshot && snapshot.runtime === "server" && !snapshot.automationOwner && told.has(key) && !kept.has(key) && !!url && url !== "about:blank";
      if (may) {
        const { surfaces } = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
        beds.set(key, { ref, snapshot, place: surfaces.findIndex((surface) => surface.kind === "preview" && surface.resourceId === tabId) });
      }
      watch.leave(may ? { url, ...(snapshot.profileId ? { profileId: snapshot.profileId } : {}) } : null);
    };
  }, [visible, environmentId, threadId, tabId, key]);
}

/** A frame of the page was painted. */
export const dpSleepFrame = (threadId: string, tabId: string) => seen.get(keyOf(threadId, tabId))?.frame();

/** What the person sends the page: typed text is lost to a sleep, so the tab stays awake. */
export function dpSleepInput(threadId: string, tabId: string, input: { type: string }) {
  // Text, keys, and an answer to the page's own dialog (a prompt's words): all would be lost.
  if (input.type === "text" || input.type === "key" || input.type === "dialog") kept.add(keyOf(threadId, tabId));
}

async function wake(threadId: string, tabId: string, open: OpenMutation) {
  const key = keyOf(threadId, tabId);
  const bed = beds.get(key);
  if (!bed) return rule.forget(threadId, tabId);
  const view = { kind: "browser" as const, threadRef: bed.ref, snapshot: bed.snapshot };
  if (!(await reopenClosedView(view, { openPreview: open, workspaceAvailable: true }))) return;
  useClosedViewStore.getState().forget(view);
  rule.forget(threadId, tabId);
  beds.delete(key);
  // Back where it stood: the reopened tab is the one now shown.
  const panels = useRightPanelStore.getState();
  const { activeSurfaceId, surfaces } = selectThreadRightPanelState(panels.byThreadKey, bed.ref);
  const at = Math.min(bed.place, surfaces.length - 1);
  if (activeSurfaceId && at >= 0) panels.moveSurface(bed.ref, activeSurfaceId, at);
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** The thread's sleeping tabs, at the end of the panel's tab strip: pressed, one wakes. */
function SleepingTabs({ threadId }: { threadId: string }) {
  const asleep = useSyncExternalStore(rule.subscribe, rule.all).filter((tab) => tab.threadId === threadId);
  const open = useAtomCommand(previewEnvironment.open) as OpenMutation;
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const any = asleep.length > 0;
  useEffect(() => {
    if (!any) return setStrip(null);
    // Among the tabs, before the strip's own + (at its end when there is none).
    const holder = document.createElement("span");
    holder.dataset.dpSleepingTabs = "";
    holder.className = "contents";
    const find = () => {
      const list = document.querySelector<HTMLElement>("[data-right-panel-tab-list] .w-max");
      if (!list) return setStrip(null);
      const add = [...list.querySelectorAll<HTMLElement>(":scope > button, :scope > * > button")].find((button) => button.getAttribute("aria-label") === "Add panel surface");
      const before = add && add.parentElement === list ? add : add?.parentElement?.parentElement === list ? add.parentElement : null;
      if (holder.parentElement !== list || (before ? holder.nextSibling !== before : holder.nextSibling !== null)) list.insertBefore(holder, before);
      setStrip(holder);
    };
    find();
    const observer = new MutationObserver(find);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      holder.remove();
    };
  }, [any]);
  if (!any || !strip) return null;
  return createPortal(
    asleep.map((tab) => {
      const title = beds.get(keyOf(tab.threadId, tab.tabId))?.snapshot.navStatus;
      const label = (title && "title" in title && title.title) || hostOf(tab.url);
      return (
        <button
          key={tab.tabId}
          type="button"
          data-dp-sleeping=""
          title={`Asleep to spare the processor: ${tab.url}. Press to open it again.`}
          className="flex h-7 max-w-40 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent"
          onClick={() => void wake(tab.threadId, tab.tabId, open)}
        >
          <MoonIcon className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
        </button>
      );
    }),
    strip,
  );
}

/**
 * The engine's error of a turn is the page's banner only while the conversation does not hold it as a row, which says it
 * with what to do next (`t3/errors.ts`). A usage limit keeps its banner: it is how a person reaches their plan.
 */
function useErrorOnce({ environmentId, threadId, threadError, threadErrorBannerKey, threadErrorClass }: ComponentProps<typeof Upstream>): string | null {
  const asks = threadError !== null && threadErrorBannerKey !== null && threadErrorClass !== "usage_limit";
  const rows = useTimelineVisibleTurnItems(asks ? scopeThreadRef(environmentId, threadId) : null);
  return asks && bridge()?.errorInRows?.(rows, threadError) ? null : threadError;
}

export function ChatBannerLane(props: ComponentProps<typeof Upstream>) {
  useErrorOver(props);
  const threadError = useErrorOnce(props);
  return (
    <>
      <div data-dp-lane="" className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col items-stretch">
        <Upstream {...props} threadError={threadError} />
        <AgentSlot threadId={props.threadId} />
        <ArchivedSlot threadRef={scopeThreadRef(props.environmentId, props.threadId)} />
      </div>
      <SleepingTabs threadId={props.threadId} />
    </>
  );
}

/** The gap between what asks and the message field, in px. */
const DOCK_GAP = 8;

/**
 * What waits for the person's yes, over the message field and the end of the conversation: in full view with its buttons
 * wherever the conversation is scrolled, as it is on the canvas card. The page draws it as a row of the conversation, which
 * comes below the window whenever the end is not followed, and above it for who reads further up. One at a time, the
 * oldest first; the others are counted. `onRoom`: the height the conversation keeps free at its end, so its last words
 * stand over this and not under it. `bottom`: where the message field's stack begins.
 */
export function DpApprovalDock({ approvals, bottom, onRoom, onWheel }: { approvals: readonly PendingApproval[]; bottom: number; onRoom: (px: number) => void; onWheel: (event: WheelEvent) => void }) {
  const dock = useRef<HTMLDivElement>(null);
  const room = useRef(onRoom);
  const wheel = useRef(onWheel);
  useLayoutEffect(() => {
    room.current = onRoom;
    wheel.current = onWheel;
  });
  const [first, ...others] = approvals;
  const shown = first !== undefined;
  useLayoutEffect(() => {
    const element = dock.current;
    if (!shown || !element) return;
    // "Scroll to end" stands on the message field's stack: over this one, it stands on this (cohesive.css).
    const area = element.closest<HTMLElement>('[data-workspace-area="conversation"]');
    const measure = () => {
      const height = element.offsetHeight + DOCK_GAP;
      room.current(height);
      area?.style.setProperty("--dp-ask-room", `${height}px`);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    // The conversation scrolls under it, but for what of it scrolls by itself (a long command).
    const turn = (event: WheelEvent) => {
      const long = event.target instanceof Element ? event.target.closest("[data-approval-detail]") : null;
      if (!long || long.scrollHeight <= long.clientHeight) wheel.current(event);
    };
    element.addEventListener("wheel", turn, { passive: false });
    return () => {
      watch.disconnect();
      element.removeEventListener("wheel", turn);
      room.current(0);
      area?.style.removeProperty("--dp-ask-room");
    };
  }, [shown]);
  // dummyPlane's own guard asks: the app lays its card in this room (src/chat/client/FramedGuard.tsx), and the page's row, whose
  // Yes would be refused, is out of sight and reach while it is there.
  const space = useRef<HTMLDivElement>(null);
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const guarded = first && b?.framed ? b.guardedThread?.(first.requestId) : undefined;
  useLayoutEffect(() => (guarded !== undefined && space.current ? bridge()?.watchGuardSlot?.(space.current, guarded) : undefined), [guarded]);
  const laid = guarded === undefined ? null : (b?.guardCard?.(guarded) ?? null);
  if (!first) return null;
  return (
    <div className="chat-composer-lane pointer-events-none absolute inset-x-0 bottom-0 z-10" data-dp-dock="">
      {/* Its ground goes on behind the message field: no words of the conversation show between the two. */}
      <div className="mx-auto w-full max-w-(--chat-content-max-width) relative rounded-t-xl bg-background" style={{ paddingBottom: bottom + DOCK_GAP }}>
        <div ref={space} aria-hidden data-dp-guard-room="" className="absolute inset-x-0" style={{ bottom: bottom + DOCK_GAP, height: `calc(100cqh - ${bottom + DOCK_GAP * 2}px)` }} />
        {/* In a window too low for it, it scrolls from its end: the buttons come first. */}
        <div
          ref={dock}
          // As tall as the app's card, also while a menu puts the page's row in its place: the conversation stays where it is.
          style={{ maxHeight: `min(${laid ? `${laid.height}px` : "100cqh"}, calc(100cqh - ${bottom + DOCK_GAP * 2}px))` }}
          className="pointer-events-auto flex flex-col-reverse overflow-y-auto rounded-xl *:shrink-0"
        >
          <div className={laid?.shown ? "invisible overflow-hidden *:my-0" : "*:my-0"} inert={laid?.shown === true} style={laid ? { minHeight: laid.height, ...(laid.shown ? { height: laid.height } : {}) } : undefined}>
            <TimelinePendingApprovalRow key={first.requestId} approval={first} />
            {others.length > 0 ? <p className="px-3 py-1.5 text-xs text-muted-foreground">{others.length} more after this one</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
