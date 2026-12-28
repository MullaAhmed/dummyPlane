import { coveredByCard } from "@/nodes/far/covered";

/** How long the pointer rests before the message under it is looked for: a pointer that crosses the canvas measures nothing. */
const REST_MS = 80;

const holds = ({ left, right, top, bottom }: DOMRect, x: number, y: number) => x >= left && x <= right && y >= top && y <= bottom;

/** The message of a chat drawn at this point, found by its box; undefined where there is none in sight. */
function messageAt(doc: Document, x: number, y: number): HTMLElement | undefined {
  // The host has no box of its own, what it holds does; the last one drawn lies over the others, a card grown for a question over all.
  const drawn = [...doc.querySelectorAll<HTMLElement>(".excalidraw [data-node-id] > :first-child")].filter((one) => one.checkVisibility?.() !== false && holds(one.getBoundingClientRect(), x, y));
  const node = drawn.find((one) => one.hasAttribute("data-ask-grown")) ?? drawn.at(-1);
  if (!node?.matches("[data-chat]") || coveredByCard(node)) return undefined;
  const log = node.querySelector<HTMLElement>('[role="log"]');
  if (!log || !holds(log.getBoundingClientRect(), x, y)) return undefined;
  return [...log.querySelectorAll<HTMLElement>("[data-said]")].find((said) => holds(said.getBoundingClientRect(), x, y));
}

/**
 * A resting card takes no pointer (Excalidraw keeps it from a node that is not the active one), so its messages never
 * hear that the pointer is on them: the one it rests on is marked here (`data-under-pointer`), and shows its time
 * (chat/SenderRow.tsx) as it would under a pointer of its own. One listener for the canvas, not one a chat. Returns a
 * function that stops listening.
 */
export function installMessageUnderPointer(doc: Document = document): () => void {
  let rest: ReturnType<typeof setTimeout> | undefined;
  let marked: HTMLElement | undefined;
  const mark = (said: HTMLElement | undefined) => {
    if (said === marked) return;
    marked?.removeAttribute("data-under-pointer");
    said?.setAttribute("data-under-pointer", "");
    marked = said;
  };
  const onMove = ({ target, clientX, clientY, buttons }: PointerEvent) => {
    clearTimeout(rest);
    // On a panel, a control or the active node: theirs. A press held is a drag.
    if (!(target instanceof HTMLCanvasElement) || buttons !== 0) return mark(undefined);
    rest = setTimeout(() => mark(messageAt(doc, clientX, clientY)), REST_MS);
  };
  // What is under the pointer moves with the wheel: looked for again once the pointer moves.
  const leave = () => {
    clearTimeout(rest);
    mark(undefined);
  };
  doc.addEventListener("pointermove", onMove, { passive: true });
  doc.addEventListener("wheel", leave, { capture: true, passive: true });
  doc.addEventListener("pointerdown", leave, { capture: true, passive: true });
  return () => {
    leave();
    doc.removeEventListener("pointermove", onMove);
    doc.removeEventListener("wheel", leave, { capture: true });
    doc.removeEventListener("pointerdown", leave, { capture: true });
  };
}
