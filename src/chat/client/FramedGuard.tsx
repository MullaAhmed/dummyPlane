/*
 * The question of dummyPlane's own guard, answered from the Chat view: the canvas's card, in the app's own window, laid over
 * the page where its approval card stands (`t3/panelSlot.ts`). The page's proxy refuses a Yes to it, as the page is not
 * ours to trust with one, and that stays: the page says where its room is and nothing more. What is asked, who asks and
 * the answer's way are the app's own, as on the canvas.
 *
 * The page could still move the card under the pointer, or draw over it. So the answers wait again (`@/lib/answerHold`) each
 * time the card comes, moves or asks something else, and there is no card while the page covers it, or has no room for all
 * of it: the page's own row then shows, with its way to the canvas.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { answerApproval } from "@/engine/chatAnswers";
import { chatStore } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { cn } from "@/lib/utils";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { ApprovalCard } from "../ApprovalCard";
import { shownApproval } from "../useChatShown";
import { tellClient } from "./bridge";
import { framedGuardStore, type PanelWish } from "./framedBrowserStore";

/** Narrower, its words and its answers no longer read well. */
const LEAST_WIDTH = 240;

/** Whether the page leaves all of the card to be seen: it stands at the foot of its room, `height` tall. */
export function seenWhole({ rect, covered, over }: PanelWish, height: number): boolean {
  if (height <= 0 || height > rect.height || rect.width < LEAST_WIDTH) return false;
  if (!covered) return true;
  const top = rect.y + rect.height - height;
  // Covered, and not where: anywhere.
  return over !== undefined && !over.some((at) => at.x < rect.x + rect.width && rect.x < at.x + at.width && at.y < top + height && top < at.y + at.height);
}

export function FramedGuard() {
  const wish = useStore(framedGuardStore, (s) => s.wish);
  const threadId = wish?.visible ? wish.threadId : undefined;
  const nodeId = useNodes((s) => (threadId === undefined ? undefined : Object.entries(s.nodes).find(([id, record]) => !s.isClosed(id) && terminalOf(record)?.engine?.threadId === threadId)?.[0]));
  const name = useNodes((s) => (nodeId ? nodeNameOf(s.nodes[nodeId]) : undefined));
  const chat = useStore(chatStore, (s) => (nodeId ? s.chats[nodeId] : undefined));
  const approvals = useMemo(() => (threadId !== undefined && chat ? waitingOn(threadId, chat).approvals : []), [threadId, chat]);
  const first = approvals.find((one) => one.guarded);
  const approval = useMemo(() => first && shownApproval(first), [first]);

  const card = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  const asked = approval !== undefined && wish?.visible === true;
  useLayoutEffect(() => {
    const element = card.current;
    if (!asked || !element) return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => {
      watch.disconnect();
      setHeight(0);
    };
  }, [asked]);
  const shown = asked && wish !== null && seenWhole(wish, height);
  // The page keeps that room free, and its own row out of sight while the card is there.
  useLayoutEffect(() => {
    if (threadId === undefined || !asked) return;
    tellClient({ dp: "guardCard", threadId, height, shown });
  }, [threadId, asked, height, shown]);
  useLayoutEffect(() => {
    if (threadId === undefined || !asked) return;
    return () => tellClient({ dp: "guardCard", threadId, height: 0, shown: false });
  }, [threadId, asked]);

  if (!asked || !nodeId) return null;
  const { x, y, width, height: room } = wish.rect;
  return (
    <div data-framed-guard="" className="pointer-events-none absolute flex flex-col justify-end [container-type:size]" style={{ left: x, top: y, width, height: room }}>
      <div
        ref={card}
        inert={!shown}
        className={cn("shrink-0 rounded-xl border border-dp-line-strong bg-dp-surface p-2 text-dp-text [&>[data-ask]]:border-t-0 [&>[data-ask]]:pt-1.5", shown ? "pointer-events-auto" : "invisible")}
      >
        <ApprovalCard
          key={approval.id}
          approval={{ ...approval, from: approval.from ? `${approval.from} (${name})` : name }}
          more={approvals.length - 1}
          place={`${shown} ${x} ${y} ${width} ${room}`}
          answer={(id, decision) => answerApproval(nodeId, id, decision)}
        />
      </div>
    </div>
  );
}
