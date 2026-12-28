import { memo, useRef, type CSSProperties, type ReactNode } from "react";
import { useStore } from "zustand";
import { plainText } from "@/agents/taskSummary";
import { useCanvas } from "@/canvas/canvasStore";
import { useCanvasWheel } from "@/canvas/canvasWheel";
import { isNodeHidden } from "@/canvas/groups";
import type { NodeKind } from "@/canvas/nodeElement";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { cn } from "@/lib/utils";
import { chromeZoom } from "@/nodes/chromeZoom";
import { farStore } from "@/nodes/far/farZoom";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { NodeHeader, NodeHeaderEnd } from "@/nodes/terminal/NodeHeader";
import { wordInk } from "@/nodes/terminal/pill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { followerMessages } from "../messages";
import { mirrorStore } from "../mirror";
import { StandMark, useStand } from "../state";
import { AgentCard } from "./AgentCard";
import { BoardCard } from "./BoardCard";
import { BrowserCard, FileCard, NoteCard, OutputCard, SubagentCard } from "./plainCards";

/** The node behind an Excalidraw embeddable, to look at: its content as the window has it, and no control that would do nothing here. */
export const NodeCard = memo(function NodeCard({ nodeId, kind }: { nodeId: string; kind: NodeKind | null }) {
  const zoom = useCanvas((s) => chromeZoom(s.view.zoom));
  const hidden = useCanvas((s) => isNodeHidden(s.frames, nodeId));
  const far = useStore(farStore, (s) => s.far) && (kind === "terminal" || kind === "fleet");
  if (hidden) return null;
  return (
    <OverCanvas nodeId={nodeId} zoom={zoom}>
      <ErrorBoundary scope="node" fallback={() => <Missing text={followerMessages.canvas.unknown} />}>
        {far ? <FarFace nodeId={nodeId} /> : <OfKind nodeId={nodeId} kind={kind} />}
      </ErrorBoundary>
    </OverCanvas>
  );
});

/** What takes the pointer in a card (follower.css) takes the wheel too: all of it that nothing there scrolls with is the canvas's. */
function OverCanvas({ nodeId, zoom, children }: { nodeId: string; zoom: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const covers = useCanvas((s) => s.activeNode !== nodeId && nodeId in s.over);
  useCanvasWheel(box);
  return (
    <div ref={box} data-node-id={nodeId} data-covers={covers ? "" : undefined} className="contents" style={{ "--dp-zoom": zoom } as CSSProperties}>
      {children}
    </div>
  );
}

const OfKind = memo(function OfKind({ nodeId, kind }: { nodeId: string; kind: NodeKind | null }) {
  switch (kind) {
    case "terminal":
    case "fleet":
      return <AgentCard nodeId={nodeId} />;
    case "kanban":
      return <BoardCard nodeId={nodeId} />;
    case "output":
      return <OutputCard nodeId={nodeId} />;
    case "note":
      return <NoteCard nodeId={nodeId} />;
    case "file":
      return <FileCard nodeId={nodeId} />;
    case "subagent":
      return <SubagentCard nodeId={nodeId} />;
    case "browser":
      return <BrowserCard nodeId={nodeId} />;
    default:
      return <Missing text={followerMessages.canvas.unknown} />;
  }
});

/** A card's frame: the window's, its header one line, what follows its body. */
export function Card({ mark, name, about, end, waiting = false, className, children }: { mark: ReactNode; name: string; about?: string; end?: ReactNode; waiting?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cn(NODE_FRAME, "bg-dp-surface text-dp-text", className)} style={frameStyle(false, waiting)}>
      <NodeHeader>
        {mark}
        <span className="min-w-0 shrink-0 truncate dp-chrome-name font-medium text-dp-text max-w-[70%]" title={name}>
          {name}
        </span>
        {about && (
          <span className="min-w-0 truncate text-dp-text-2" title={about}>
            {about}
          </span>
        )}
        {end && <NodeHeaderEnd>{end}</NodeHeaderEnd>}
      </NodeHeader>
      {children}
    </div>
  );
}

export const Missing = ({ text }: { text: string }) => <div className="grid h-full place-items-center rounded-xl border border-dp-line bg-dp-surface p-6 text-center text-(length:--text-ui) leading-5 text-dp-text-2">{text}</div>;

/** An agent seen from afar, where its card's words are too small to read: its mark, its name and its state, in screen pixels, as many lines as fit whole. */
function FarFace({ nodeId }: { nodeId: string }) {
  const stand = useStand(nodeId);
  const step = useStore(farStore, (s) => s.step);
  const chat = useStore(mirrorStore, (s) => s.chats[nodeId]);
  if (!stand) return <Missing text={followerMessages.canvas.missingNode} />;
  const { tone, label } = stand.pill;
  // What asks for the person says what it asks, as on the PC: from afar is how a canvas of agents is watched.
  const asks = tone === "waiting" ? (stand.activity?.message ?? chat?.wants) : tone === "failed" ? (stand.activity?.failed || chat?.error) : undefined;
  return (
    <div data-far-card={nodeId} className="relative h-full overflow-hidden bg-dp-terminal-head" style={{ border: `${1 / step}px solid ${tone === "waiting" ? "var(--dp-wait)" : tone === "failed" ? "var(--dp-danger)" : "var(--dp-line)"}`, borderRadius: 12 / step }}>
      <div className="flex origin-top-left flex-col justify-center gap-1 p-2.5 [container:dp-far/size]" style={{ width: `${step * 100}%`, height: `${step * 100}%`, transform: `scale(${1 / step})` }}>
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot state={DOT_OF_TONE[tone]} large label={label} />
          <StandMark stand={stand} className="size-3.5" />
          <span className="min-w-0 truncate text-sm font-semibold text-dp-text">{stand.name}</span>
        </div>
        <p className={cn("hidden truncate text-xs text-dp-text-2 [@container_dp-far_(height>=40px)]:block", wordInk(tone))}>{label}</p>
        {stand.work && <p className="hidden truncate text-xs text-dp-text-2 [@container_dp-far_(height>=60px)]:block">{stand.work}</p>}
        {asks && (
          <div className={cn("mt-1 hidden rounded-md border px-2 py-1 [@container_dp-far_(height>=115px)]:block", tone === "waiting" ? "border-dp-wait" : "border-dp-danger")}>
            <p className="line-clamp-2 text-xs break-words text-dp-text">{plainText(asks)}</p>
          </div>
        )}
      </div>
    </div>
  );
}
