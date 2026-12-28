import { useEffect, useRef } from "react";
import { Maximize2, Scale } from "lucide-react";
import { useStore } from "zustand";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { spawnedTask } from "@/agents/taskSummary";
import { takeOut, useArchivedChat } from "@/chat/archived";
import { TakeOutButton } from "@/chat/ArchivedBar";
import { chatMessages } from "@/chat/messages";
import { memberOf } from "@/mission/store";
import { isAsleep, type TerminalPayload } from "@/nodes/types";
import { agentUnheardStore } from "@/store/agentUnheard";
import type { AgentActivity } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { WithoutMark } from "@/nodes/without/WithoutLine";
import { expandTerminal, settleMinimizedSize } from "./minimize";
import { HeaderButton } from "./NodeHeader";
import { StatusPill } from "./StatusPill";

function firstLine(text: string): string {
  return text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
}

/**
 * What the card says under the name: its last report, else its mission task,
 * else the step under way, else what it was asked when it was spawned (said in
 * a line, as in its header), else its title.
 */
export function cardLine(payload: TerminalPayload, task?: string): string {
  if (payload.lastReport?.summary) return firstLine(payload.lastReport.summary);
  if (task) return firstLine(task);
  const step = payload.steps?.find((s) => s.state === "en_cours")?.title;
  return step ?? spawnedTask(payload)?.line ?? firstLine(payload.title);
}

/**
 * A minimized terminal (./minimize.ts): its agent and name, where it stands,
 * one line of what it did, and the way back to full size. A double-click
 * anywhere on it expands it, even before Excalidraw has made it active (an
 * inactive node gets no pointer events: the canvas hears the double-click).
 * Its Expand takes a press whether or not the node is active, as a header's
 * buttons do (canvas/liveControls.ts).
 */
export function MinimizedCard(props: { nodeId: string; payload: TerminalPayload; status: TerminalStatus; activity?: AgentActivity }) {
  const { nodeId, payload, status, activity } = props;
  const all = useMessages(nodesMessages);
  const t = all.minimized;
  // What is wrong with its guard takes the line's place, as the card has room for one.
  const why = useStore(agentUnheardStore, (s) => s.nodes[nodeId]);
  const task = useNodes(() => memberOf(nodeId, { evenClosed: true })?.member.task);
  // Archived out of the app's sight (a paired browser), its card says so: over its last report, which is no longer where it stands.
  const archived = useArchivedChat(nodeId);
  const archivedWord = useMessages(chatMessages).archived.word;
  const ref = useRef<HTMLDivElement>(null);
  const meta = AGENTS[payload.agent];
  const report = payload.lastReport;
  const line = cardLine(payload, task);
  // A sub-agent's line says its task: its title says the excerpt, as its header's tooltip does.
  const spawned = spawnedTask(payload);
  const lineTitle = report?.summary ?? (spawned && line === spawned.line ? spawned.detail : line);

  // Minimized while its scene was not on screen: its element takes the card's height now.
  useEffect(() => {
    const frame = requestAnimationFrame(() => settleMinimizedSize(nodeId));
    return () => cancelAnimationFrame(frame);
  }, [nodeId]);

  useEffect(() => {
    const card = ref.current;
    const canvas = card?.closest<HTMLElement>(".excalidraw");
    if (!card || !canvas) return;
    const onDoubleClick = (event: MouseEvent) => {
      const box = card.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) return;
      event.preventDefault();
      event.stopPropagation();
      expandTerminal(nodeId);
    };
    canvas.addEventListener("dblclick", onDoubleClick, true);
    return () => canvas.removeEventListener("dblclick", onDoubleClick, true);
  }, [nodeId]);

  return (
    <div ref={ref} data-minimized={nodeId} data-node-chrome="" className="flex h-full min-h-0 flex-col justify-center bg-dp-terminal-head px-3 dp-chrome-text">
      <div className="flex h-8 shrink-0 items-center gap-2">
        {/* The Decider keeps its own mark folded too (./TerminalHeader.tsx). */}
        {payload.decider ? <Scale aria-hidden data-decider-mark className="size-4 shrink-0 text-dp-text-2" /> : <meta.Icon aria-hidden className="size-4 shrink-0" />}
        {/* "Double-click to expand" on the name, not on the whole card: there it showed over the Expand button's hint. */}
        <span className="min-w-0 truncate dp-chrome-name font-medium text-dp-text" title={t.doubleClickExpand}>
          {payload.name || meta.label}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <WithoutMark payload={payload} running={status.state === "running"} />
          {/* Its report while it rests; Working again as soon as it is. */}
          <StatusPill status={status} activity={activity} indigo={meta.tint === INDIGO} report={report?.status} asleep={isAsleep(payload)} shell={payload.agent === "shell"} word={archived ? { label: archivedWord, tone: "stopped" } : undefined} />
          <HeaderButton label={t.expand} onClick={() => expandTerminal(nodeId)}>
            <Maximize2 />
          </HeaderButton>
        </div>
      </div>
      {/* Under the name: the 16px icon and its 8px gap. */}
      {archived ? (
        <TakeOutButton press={() => takeOut(payload.engine?.threadId ?? "")} className="ml-6 self-start" />
      ) : why ? (
        <p role="status" data-unheard-card={nodeId} title={all.guard[why].what} className="truncate pl-6 leading-5 text-dp-danger">
          {all.guard[why].title}
        </p>
      ) : (
        line && (
          <p title={lineTitle} className="truncate pl-6 leading-5 text-dp-text-2">
            {line}
          </p>
        )
      )}
    </div>
  );
}
