import type { CSSProperties, ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { ChatBody, type ChatBodyProps } from "./ChatBody";

interface Props extends Omit<ChatBodyProps, "roomy"> {
  nodeId: string;
  header: ReactNode;
  selected?: boolean;
  rootRef?: RefObject<HTMLDivElement | null>;
  /** Its entrance on the canvas, after this many milliseconds; null for none. */
  enterDelay?: number | null;
  children?: ReactNode;
}

/**
 * The zoom its header counter-scales by stops here (nodes/chromeZoom.ts): no words of a conversation are written by it,
 * and without this every row of every chat would be styled anew at each step of a zoom.
 */
const NO_ZOOM = { "--dp-zoom": 1 } as CSSProperties;

/**
 * A chat on the canvas: a node's frame and header, then the chat on a pane of its own. Not on a terminal's ground, which
 * is dark in every palette: a chat's words are the interface's, and Calm's dark green ones would be lost on it.
 */
export function ChatCard({ nodeId, header, selected = false, rootRef, enterDelay = null, children, ...body }: Props) {
  const { approvals, questions, secrets } = body.shown;
  const frame = frameStyle(selected, approvals.length + questions.length + secrets.length > 0);
  return (
    <div
      ref={rootRef}
      data-terminal={nodeId}
      data-chat=""
      className={cn(NODE_FRAME, enterDelay !== null && "dp-enter")}
      style={enterDelay === null ? frame : { ...frame, animationDelay: `${enterDelay}ms` }}
    >
      {header}
      <div data-chat-body="" className="relative flex min-h-0 flex-1 flex-col bg-dp-surface" style={NO_ZOOM}>
        <ChatBody {...body} />
      </div>
      {children}
    </div>
  );
}
