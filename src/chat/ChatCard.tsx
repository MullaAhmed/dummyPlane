import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { ChatBody, type ChatBodyProps } from "./ChatBody";

interface Props extends Omit<ChatBodyProps, "roomy"> {
  nodeId: string;
  header: ReactNode;
  /** Under the chat: where its agent stands, its router and Link, as a terminal's foot (`AgentFoot`). */
  foot?: ReactNode;
  selected?: boolean;
  rootRef?: RefObject<HTMLDivElement | null>;
  /** Its entrance on the canvas, after this many milliseconds; null for none. */
  enterDelay?: number | null;
  /** Its conversation is drawn anew each time this changes (`./redraw.ts`): header, foot and the card itself stay. */
  drawKey?: number;
  /** Grown for a question: it lies over what it covers (theme/excalidraw.css). */
  grown?: boolean;
  children?: ReactNode;
}

/**
 * The zoom its header counter-scales by stops here (nodes/chromeZoom.ts): no words of a conversation are written by it,
 * and without this every row of every chat would be styled anew at each step of a zoom.
 */
const NO_ZOOM = { "--dp-zoom": 1 } as CSSProperties;

/**
 * Keeps on the card the size it was last seen at. Excalidraw makes the box of a node out of view 0 px wide, and the
 * browser would lay the whole conversation out again at that width, then once more when it comes back: hidden, the card
 * holds this size instead (theme/excalidraw.css).
 */
function holdSize(card: HTMLElement): () => void {
  if (typeof ResizeObserver === "undefined") return () => undefined;
  const watch = new ResizeObserver((entries) => {
    const size = entries.at(-1)?.borderBoxSize[0];
    if (!size || size.inlineSize === 0) return;
    card.style.setProperty("--dp-card-width", `${size.inlineSize}px`);
    card.style.setProperty("--dp-card-height", `${size.blockSize}px`);
  });
  watch.observe(card);
  return () => watch.disconnect();
}

/**
 * A chat on the canvas: a node's frame, header and foot, a terminal's own, then the chat on a pane of its own between
 * them. Its words are read at length, so that pane lets through as little of the picture as a page's (`dp-page`), the
 * header and the foot as much as a bar. Not on a terminal's ground, which is dark in every palette: a chat's words are the interface's, and Calm's dark
 * green ones would be lost on it.
 */
export function ChatCard({ nodeId, header, foot, selected = false, rootRef, enterDelay = null, drawKey = 0, grown = false, children, ...body }: Props) {
  const { approvals, questions, secrets, blocked, asks } = body.shown;
  const own = useRef<HTMLDivElement>(null);
  const root = rootRef ?? own;
  useEffect(() => (root.current ? holdSize(root.current) : undefined), [root]);
  const frame = frameStyle(selected, approvals.length + questions.length + secrets.length > 0 || blocked !== undefined || asks !== undefined);
  return (
    <div
      ref={root}
      data-terminal={nodeId}
      data-chat=""
      data-ask-grown={grown ? "" : undefined}
      className={cn(NODE_FRAME, enterDelay !== null && "dp-enter")}
      style={enterDelay === null ? frame : { ...frame, animationDelay: `${enterDelay}ms` }}
    >
      {header}
      <div data-chat-body="" className="dp-page relative flex min-h-0 min-w-0 flex-1 flex-col bg-dp-surface" style={NO_ZOOM}>
        <ChatBody key={drawKey} {...body} />
      </div>
      {foot}
      {children}
    </div>
  );
}
