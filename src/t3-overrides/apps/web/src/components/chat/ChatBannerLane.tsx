// dummyPlane override of apps/web/src/components/chat/ChatBannerLane.tsx: T3's own banners, then dummyPlane's slot for
// the thread: what its agent is (name and state, as the canvas card says), its steps, the board card it holds, its last
// report, its memory, what waits on the person in dummyPlane (the Library's question, a setup to approve), that a
// thread an agent in terminal view writes is read only, and Show on canvas.
// What it shows comes from the app over the bridge (t3/bridge.ts). The slot stays: it stands in the banner lane's own
// insets (clear of the details card) and the timeline keeps its height free at the top, so it covers no message.
import { useEffect, useState, useSyncExternalStore, type ComponentProps } from "react";
import { ChatBannerLane as Upstream } from "t3-upstream:apps/web/src/components/chat/ChatBannerLane.tsx";

type Agent = {
  name: string;
  state: string;
  steps: { title: string; state: string }[];
  card?: { title: string; board: string; column: string };
  report?: { word: string; summary: string };
  waiting?: string;
  memory?: string;
  readOnly?: string;
};
type Bridge = {
  framed: boolean;
  agent: (threadId: string) => Agent | undefined;
  subscribe: (listener: () => void) => () => void;
  version: () => number;
  showOnCanvas: (threadId: string) => void;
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

function AgentSlot({ threadId }: { threadId: string }) {
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const agent = b?.agent(threadId);
  const shown = !!b?.framed && !!agent;
  useReserve(shown ? element : null);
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
      {agent.waiting && <span className="font-medium text-warning">{agent.waiting}</span>}
      {agent.readOnly && <span className="font-medium text-foreground">{agent.readOnly}</span>}
      <button type="button" className="ml-auto rounded px-1.5 py-0.5 text-foreground hover:bg-accent" onClick={() => b.showOnCanvas(threadId)}>
        Show on canvas
      </button>
    </div>
  );
}

export function ChatBannerLane(props: ComponentProps<typeof Upstream>) {
  return (
    <>
      <Upstream {...props} />
      <div className="chat-banner-lane pointer-events-none absolute top-0 z-30 flex flex-col items-stretch">
        <AgentSlot threadId={props.threadId} />
      </div>
    </>
  );
}
