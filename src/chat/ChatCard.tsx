import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { cn } from "@/lib/utils";
import { frameStyle, NODE_FRAME } from "@/nodes/terminal/frame";
import { ChatBody, type ChatBodyProps } from "./ChatBody";
import { FindBar } from "./find/FindBar";
import { onFindAsked } from "./find/request";
import { createSought, SoughtContext } from "./find/sought";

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
 * Find in this card's chat (`./find`): opened by Ctrl+F while the card has the keyboard, and from outside
 * (`onFindAsked`). `asked` counts the askings, 0 while it is closed. Closed, the keyboard goes back where it was in the
 * card, else to the message field.
 */
function useFind(nodeId: string, root: RefObject<HTMLDivElement | null>) {
  const [sought] = useState(createSought);
  const [asked, setAsked] = useState(0);
  const from = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const card = root.current;
    if (!card) return;
    const open = () => {
      const held = document.activeElement;
      if (held instanceof HTMLElement && card.contains(held) && !held.closest("[data-chat-find]")) from.current = held;
      setAsked((n) => n + 1);
    };
    // Heard on its way down: the card's own parts let no key climb (`useNativeKeyDown`), and Excalidraw has a find of its own.
    const listen = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) open();
    };
    card.addEventListener("keydown", listen, { capture: true });
    const stop = onFindAsked(nodeId, open);
    return () => {
      card.removeEventListener("keydown", listen, { capture: true });
      stop();
    };
  }, [nodeId, root]);
  const close = () => {
    // Drawn first: the message field may have given way to find (`ChatBody`), and what is not there takes no keyboard.
    flushSync(() => setAsked(0));
    const back = from.current?.isConnected ? from.current : root.current?.querySelector<HTMLElement>("[data-chat-field]");
    from.current = null;
    back?.focus({ preventScroll: true });
  };
  return { sought, asked, close };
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
  const find = useFind(nodeId, root);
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
      <div data-chat-body="" data-finding={find.asked > 0 ? "" : undefined} className="dp-page relative flex min-h-0 min-w-0 flex-1 flex-col bg-dp-surface" style={NO_ZOOM}>
        {find.asked > 0 && <FindBar shown={body.shown} earlier={body.actions.earlier} within={root} sought={find.sought} asked={find.asked} close={find.close} />}
        <SoughtContext value={find.sought}>
          <ChatBody key={drawKey} {...body} />
        </SoughtContext>
      </div>
      {foot}
      {children}
    </div>
  );
}
