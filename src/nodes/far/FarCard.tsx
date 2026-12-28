import { useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from "react";
import { Network, Scale, TriangleAlert } from "lucide-react";
import { useStore } from "zustand";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { AgentMark } from "@/agents/marks/AgentMark";
import { plainText } from "@/agents/taskSummary";
import { workLine } from "@/agents/workLine";
import { useCanvas } from "@/canvas/canvasStore";
import { useCanvasWheel } from "@/canvas/canvasWheel";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { memberOf } from "@/mission/store";
import { useShownRam } from "@/store/agentRam";
import { useActivity, type AgentActivity } from "@/store/agentActivity";
import { useNodes, type NodeRecord } from "@/store/nodes";
import { useTerminalStatus, type TerminalStatus } from "@/store/terminalStatus";
import { isAsleep, readFleetPayload, type TerminalPayload } from "@/nodes/types";
import { shellMessages } from "@/shell/messages";
import { useFleetWord } from "../fleet/FleetStatusPill";
import { nodesMessages } from "../messages";
import { ArrivalFlash } from "../terminal/ArrivalFlash";
import { useArchivedChat } from "@/chat/archived";
import { chatMessages } from "@/chat/messages";
import { cardLine } from "../terminal/MinimizedCard";
import { pillActivity, pillOf, wordInk, type PillTone } from "../terminal/pill";
import { DOT_OF_TONE, StatusDot } from "../terminal/StatusDot";
import { farStore } from "./farZoom";

/** What the card says of its agent, whichever kind of node it is. */
interface Read {
  name: string;
  payload: TerminalPayload | undefined;
  status: TerminalStatus;
  activity: AgentActivity | undefined;
  label: string;
  tone: PillTone;
  fleet: boolean;
  /** What it works on: its task, else its title. */
  task: string;
}

/**
 * What matters most of an agent, one thing: what it asks, why it failed, what the Decider holds, else the line its
 * minimized card says. `box` frames what asks for the person or for the Decider.
 */
function matter(read: Read, mission: string | undefined, t: { asks: string; decision: Record<string, string> }): { box: "wait" | "danger" | "quiet" | null; text: string } {
  const { payload, status, activity, tone } = read;
  if (activity?.deciding) return { box: "quiet", text: activity.message || t.asks };
  if (status.state === "running" && activity?.activity === "waiting") return { box: "wait", text: (activity.decision ? t.decision[activity.decision] : activity.message) || t.asks };
  if (tone === "failed") {
    const why = status.state === "error" ? status.message : (activity?.failed ?? plainText(payload?.lastReport?.summary ?? ""));
    // No reason known: its word at the foot says Failed already.
    return why ? { box: "danger", text: why } : { box: null, text: "" };
  }
  // A blocked report: it asks for the person in its own words.
  if (tone === "waiting") return { box: "wait", text: plainText(payload?.lastReport?.summary ?? "") || t.asks };
  const line = payload ? cardLine(payload, mission) : "";
  // Its task already stands above: it is not said twice.
  return { box: null, text: line === read.task ? "" : line };
}

const BOX = {
  wait: "rounded-md border border-dp-wait px-2 py-1 text-dp-text",
  danger: "rounded-md border border-dp-danger px-2 py-1 text-dp-text",
  quiet: "rounded-md border border-dp-line bg-dp-hover px-2 py-1 text-dp-text",
};

/** The card's edge, as its terminal's frame: the accent when selected, the colour of what asks for the person, else a hairline. */
function edgeOf(selected: boolean, tone: PillTone): string {
  if (selected) return "var(--dp-accent)";
  if (tone === "waiting") return "var(--dp-wait)";
  return tone === "failed" ? "var(--dp-danger)" : "var(--dp-line)";
}

/**
 * What the card covers is unseen (index.css), and takes no keyboard: nobody types into what they cannot see. A terminal
 * typed in when the zoom went out gets it back when its card goes, unless a press or something else took it meanwhile.
 */
function useKeyboardKept(card: RefObject<HTMLElement | null>) {
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = card.current?.parentElement;
    const at = document.activeElement;
    held.current = at instanceof HTMLElement && node?.contains(at) ? at : null;
    held.current?.blur();
    const drop = () => (held.current = null);
    const refuse = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && !card.current?.contains(target)) target.blur();
    };
    document.addEventListener("pointerdown", drop, true);
    node?.addEventListener("focusin", refuse);
    return () => {
      document.removeEventListener("pointerdown", drop, true);
      node?.removeEventListener("focusin", refuse);
    };
  }, [card]);
  // Once the card is gone, not before: a hidden field takes no keyboard.
  useEffect(
    () => () => {
      const was = held.current;
      if (was?.isConnected && document.activeElement === document.body) was.focus({ preventScroll: true });
    },
    [],
  );
}

/** What the card covers is left out of what a screen reader reads, as it is out of sight; looked at after each drawing, as the node under it can become another (a chat turned into its terminal). */
function useUnread(card: RefObject<HTMLElement | null>) {
  const hidden = useRef(new Set<Element>());
  useLayoutEffect(() => {
    for (const under of card.current?.parentElement?.children ?? []) {
      if (under === card.current || under.hasAttribute("aria-hidden")) continue;
      under.setAttribute("aria-hidden", "true");
      hidden.current.add(under);
    }
  });
  useLayoutEffect(() => {
    const all = hidden.current;
    return () => {
      all.forEach((under) => under.removeAttribute("aria-hidden"));
      all.clear();
    };
  }, []);
}

/**
 * A terminal or a Fleet seen from afar (./farZoom.ts): a card laid out in screen pixels whatever the zoom, over the
 * node, which keeps its size and its process under it, unseen (index.css). Drawn small, only its mark and its name. It
 * reads the stores alone, never an xterm, so a chat's node has the same card. It takes no press of its own.
 */
function Card({ nodeId, read, mission }: { nodeId: string; read: Read; mission: string | undefined }) {
  const t = useMessages(nodesMessages).far;
  const notice = useMessages(shellMessages).notification;
  const step = useStore(farStore, (s) => s.step);
  const selected = useCanvas((s) => s.view.selectedIds.includes(nodeId));
  const ram = useShownRam(nodeId);
  const now = useNow(15_000);
  const box = useRef<HTMLDivElement>(null);
  useKeyboardKept(box);
  useUnread(box);
  // Over the active node the card takes the wheel itself: the person could not zoom back in with the pointer on it.
  useCanvasWheel(box);
  const { name, payload, status, activity, label, tone, fleet, task } = read;
  const agent = payload?.agent ?? "claude";
  const decider = payload?.decider === true;
  // A chat runs in the engine: it has no process of its own, and no memory figure.
  const shownRam = payload?.engine === undefined && status.state === "running" ? ram : undefined;
  const since = status.state === "running" && activity ? formatDuration(now - activity.since) : null;
  const said = matter(read, mission, { asks: notice.question, decision: notice.decision });
  // The outer box is in the canvas's pixels: its edge and corners are written larger by the zoom's inverse.
  const frame: CSSProperties = { borderColor: edgeOf(selected, tone), borderWidth: 1 / step, borderStyle: decider ? "dotted" : "solid", borderRadius: 12 / step };
  return (
    <div ref={box} data-far-card={nodeId} className="absolute inset-0 overflow-hidden bg-dp-terminal-head" style={frame}>
      <div className="origin-top-left [container:dp-far/size]" style={{ width: `${step * 100}%`, height: `${step * 100}%`, transform: `scale(${1 / step})` }}>
        <div className="flex h-full flex-col gap-1 p-2.5 text-(length:--text-ui) leading-5 [@container_dp-far_(height>=170px)]:gap-1.5 [@container_dp-far_(height>=170px)]:p-3 [@container_dp-far_(width<180px)_or_(height<100px)]:justify-center [@container_dp-far_(width<180px)_or_(height<100px)]:p-1.5">
          <div className="flex min-w-0 shrink-0 items-center gap-2 [@container_dp-far_(width<180px)_or_(height<100px)]:justify-center">
            <StatusDot state={DOT_OF_TONE[tone]} large label={label} />
            {fleet && <Network aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />}
            {/* The name gives way last: its CLI's label is cut first. */}
            <span data-far-name className="max-w-[60%] shrink-0 truncate text-sm font-semibold text-dp-text [@container_dp-far_(width<180px)_or_(height<100px)]:max-w-[calc(100%-1.5rem)]">
              {name}
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-xs text-dp-text-2 [@container_dp-far_(width<180px)_or_(height<100px)]:hidden">
              {decider ? <Scale aria-hidden data-decider-mark className="size-3.5 shrink-0" /> : <AgentMark agent={agent} className="size-3.5 shrink-0" />}
              <span className="truncate">{decider ? t.decider : AGENTS[agent].label}</span>
            </span>
            {shownRam && (
              <span data-far-ram className={cn("ml-auto flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums [@container_dp-far_(width<180px)_or_(height<100px)]:hidden", shownRam.large ? "text-dp-wait" : "text-dp-text-2")}>
                {shownRam.large && <TriangleAlert aria-hidden className="size-3.5" />}
                {shownRam.text}
              </span>
            )}
          </div>
          {/* Drawn small, what asks for the person says so in a word where one more line fits: a colour alone does not say what. */}
          {(tone === "waiting" || tone === "failed") && (
            <p data-far-word className={cn("hidden max-w-full shrink-0 truncate text-center text-xs font-medium [@container_dp-far_((width<180px)_or_(height<100px))_and_(height>=52px)]:block", wordInk(tone))}>{label}</p>
          )}
          <div data-far-more className="flex min-h-0 flex-1 flex-col gap-1 [@container_dp-far_(height>=170px)]:gap-1.5 [@container_dp-far_(width<180px)_or_(height<100px)]:hidden">
            {task && <p className="shrink-0 truncate pl-6 text-dp-text-2">{task}</p>}
            {said.text && (
              <div className="min-h-0 overflow-hidden">
                <p data-far-matter={said.box ?? "line"} // As many lines as the card has room for: a box is never cut through.
                  className={cn("line-clamp-1 break-words [@container_dp-far_(height>=136px)]:line-clamp-2 [@container_dp-far_(height>=200px)]:line-clamp-4", said.box ? BOX[said.box] : "pl-6 text-dp-text-2")}>
                  {said.text}
                </p>
              </div>
            )}
            {shownRam?.large && <p className="shrink-0 pl-6 text-xs text-dp-wait">{t.large}</p>}
            <p data-far-foot className="mt-auto flex shrink-0 items-baseline gap-1.5 pl-6 text-xs">
              <span className={cn("font-medium text-dp-text", wordInk(tone))}>{label}</span>
              {since && (
                <span className="text-dp-text-2">
                  <Figures text={`· ${since}`} />
                </span>
              )}
            </p>
          </div>
        </div>
      </div>
      {/* The node's own is unseen with it. */}
      {!fleet && <ArrivalFlash nodeId={nodeId} />}
    </div>
  );
}

function TerminalCard({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const mission = useNodes(() => memberOf(nodeId, { evenClosed: true })?.member.task);
  const shell = payload.agent === "shell";
  const archivedWord = useMessages(chatMessages).archived.word;
  const archived = useArchivedChat(nodeId);
  const pill = archived ? { label: archivedWord, tone: "stopped" as const } : pillOf(status, pillActivity(status, activity, shell), AGENTS[payload.agent].tint === INDIGO, payload.lastReport?.status, isAsleep(payload));
  const task = workLine(payload);
  const read: Read = { name: payload.name || AGENTS[payload.agent].label, payload, status, activity, label: pill.label, tone: pill.tone, fleet: false, task };
  return <Card nodeId={nodeId} read={read} mission={mission} />;
}

function FleetCard({ nodeId }: { nodeId: string }) {
  const raw = useNodes((s) => (s.nodes[nodeId]?.kind === "fleet" ? s.nodes[nodeId].payload : undefined));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  const word = useFleetWord(nodeId, status, activity);
  if (!raw) return null;
  const fleet = readFleetPayload(raw);
  const pill = word ?? pillOf(status, pillActivity(status, activity), false, fleet.session?.lastReport?.status);
  const read: Read = { name: fleet.name, payload: fleet.session, status, activity, label: pill.label, tone: pill.tone, fleet: true, task: fleet.mission?.task?.split(/\r?\n/)[0] ?? "" };
  return <Card nodeId={nodeId} read={read} mission={undefined} />;
}

/** Whether a node has a card from afar: a Fleet, or a terminal that is not minimized. NodeHost hides what the card covers, so it must know. */
export const hasFarCard = (record: NodeRecord | undefined) => record?.kind === "fleet" || (record?.kind === "terminal" && !record.payload.minimized);

/** The card of `nodeId`, a terminal that shows its body (a minimized one keeps its own card) or a Fleet. */
export function FarCard({ nodeId }: { nodeId: string }) {
  const record = useNodes((s) => s.nodes[nodeId]);
  if (record?.kind === "fleet") return <FleetCard nodeId={nodeId} />;
  if (record?.kind !== "terminal" || record.payload.minimized) return null;
  return <TerminalCard nodeId={nodeId} payload={record.payload} />;
}
