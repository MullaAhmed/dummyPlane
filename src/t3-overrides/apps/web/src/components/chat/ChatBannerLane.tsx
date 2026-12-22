// dummyPlane override of apps/web/src/components/chat/ChatBannerLane.tsx: T3's own banners, then dummyPlane's slot for
// the thread: what its agent is (name and state, as the canvas card says), its steps, the board card it holds, its last
// report, its memory, what waits on the person in dummyPlane (the Library's question, a setup to approve), that a
// thread an agent in terminal view writes is read only (its composer off, and Back to chat view for a chat in terminal
// view), and Show on canvas.
// What it shows comes from the app over the bridge (t3/bridge.ts). The slot stays: it stands in the banner lane's own
// insets (clear of the details card) and the timeline keeps its height free at the top, so it covers no message.
import { useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { MoonIcon } from "lucide-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, PreviewSessionSnapshot, ScopedThreadRef } from "@t3tools/contracts";
import type { PreviewStreamControl } from "@t3tools/client-runtime/preview/server-browser-stream";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own sleep rule (src/engine/browser/sleepRule.ts).
import { createTabSleep, type Watch } from "dp:sleep";
import { ChatBannerLane as Upstream } from "t3-upstream:apps/web/src/components/chat/ChatBannerLane.tsx";
import { closePreviewSession } from "~/components/preview/closePreviewSession";
import { useClosedViewStore } from "~/closedViewStore";
import { readThreadPreviewState } from "~/previewStateStore";
import { reopenClosedView } from "~/reopenClosedView";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

type Agent = {
  name: string;
  state: string;
  steps: { title: string; state: string }[];
  card?: { title: string; board: string; column: string };
  report?: { word: string; summary: string };
  waiting?: string;
  memory?: string;
  readOnly?: string;
  back?: { label: string; why: string | null };
};
type Bridge = {
  framed: boolean;
  agent: (threadId: string) => Agent | undefined;
  subscribe: (listener: () => void) => () => void;
  version: () => number;
  showOnCanvas: (threadId: string) => void;
  backToChat?: (threadId: string) => void;
};

const bridge = (): Bridge | undefined => (window as unknown as { __dpBridge?: Bridge }).__dpBridge;
const none = () => () => undefined;
const zero = () => 0;

/** The room the slot takes, kept free at the top of the timeline (`--dp-slot-reserve`). */
const RESERVE = "--dp-slot-reserve";
if (typeof document !== "undefined" && !document.getElementById("dp-slot-reserve")) {
  const style = document.createElement("style");
  style.id = "dp-slot-reserve";
  style.textContent = `[data-chat-canvas] .messages-timeline-scroll { padding-top: var(${RESERVE}, 0px); }`;
  document.head.append(style);
}

function useReserve(element: HTMLElement | null) {
  useEffect(() => {
    if (!element) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty(RESERVE, `${Math.ceil(element.getBoundingClientRect().height) + 12}px`));
    observer.observe(element);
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
    // T3 draws its composer again as the thread changes: each new one is held too.
    const observer = new MutationObserver(hold);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      root.classList.remove("dp-composer-off");
      document.querySelectorAll<HTMLElement>(COMPOSER).forEach((form) => (form.inert = false));
    };
  }, [off]);
}

function AgentSlot({ threadId }: { threadId: string }) {
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const agent = b?.agent(threadId);
  const shown = !!b?.framed && !!agent;
  useReserve(shown ? element : null);
  useComposerOff(shown && !!agent?.readOnly);
  if (!b || !shown || !agent) return null;
  const now = agent.steps.find((step) => step.state === "in_progress") ?? agent.steps.findLast((step) => step.state === "done");
  const done = agent.steps.filter((step) => step.state === "done").length;
  return (
    <div
      ref={setElement}
      data-dp-agent=""
      className="pointer-events-auto mx-auto mt-2 flex w-fit max-w-[min(var(--chat-content-max-width),calc(100%-1.5rem))] flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-sm"
    >
      <span className="font-medium text-foreground">{agent.name}</span>
      <span>{agent.state}</span>
      {agent.memory && (
        <span className="tabular-nums" title="Memory its process holds">
          {agent.memory}
        </span>
      )}
      {agent.steps.length > 0 && now && (
        <span title={agent.steps.map((step) => `${step.state === "done" ? "✓" : step.state === "in_progress" ? "…" : "·"} ${step.title}`).join("\n")}>
          {done}/{agent.steps.length} · {now.title}
        </span>
      )}
      {agent.card && (
        <span title={agent.card.board}>
          {agent.card.title} · {agent.card.column}
        </span>
      )}
      {agent.report && <span title={agent.report.summary}>{agent.report.word}</span>}
      {/* What waits on the person is answered on its card (the guard's yes is not given from here): one press goes there. */}
      {agent.waiting && (
        <button
          type="button"
          data-dp-answer=""
          title="Answer it on its card in dummyPlane"
          className="rounded px-1.5 py-0.5 font-medium text-warning underline-offset-2 hover:bg-accent hover:underline"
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
          className="rounded bg-primary px-1.5 py-0.5 font-medium text-primary-foreground hover:bg-primary/90 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={() => (agent.back?.why ? undefined : b.backToChat?.(threadId))}
        >
          {agent.back.label}
        </button>
      )}
      <button type="button" className="ml-auto rounded px-1.5 py-0.5 text-foreground hover:bg-accent" onClick={() => b.showOnCanvas(threadId)}>
        Show on canvas
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Sleeping tabs. The engine's browser cannot freeze a page: a moving page costs its cores watched or not, none once its
// tab is closed. So a tab the person opened, left out of sight on a moving page for a while, sleeps by the app's own
// rule (`dp:sleep`, src/engine/browser/sleepRule.ts): closed in the engine as T3 closes a tab (`closePreviewSession`,
// which keeps it in T3's closed views too), and kept in the tab strip with a sleeping mark; pressed, it opens again as
// T3 reopens a closed tab (`reopenClosedView`: the same address, size, profile, zoom and colours), back in its place.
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

export function ChatBannerLane(props: ComponentProps<typeof Upstream>) {
  return (
    <>
      <Upstream {...props} />
      <div className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col items-stretch">
        <AgentSlot threadId={props.threadId} />
      </div>
      <SleepingTabs threadId={props.threadId} />
    </>
  );
}
