// The tail of an answer: the second press of a double click on what asks. The first has answered and its card is gone, so
// the second lands on the conversation behind it. The page reads any press there, while its list catches up with the rows
// that changed, as the reader's leaving the end, and follows it no more: what asked next came below the window, in a
// conversation fallen to its top (the patch of timelineViewport.ts). Such a press leaves nothing: it was meant for the card.
import { ANSWER_HOLD_MS } from "../src/lib/answerHold";

/** What asks: an approval over the message field, and the questions and plans in the field's own stack. */
const ASKS = '[data-v2-item-type="approval_request"], [data-chat-composer-overlay]';
/** As far as a hand moves within a double click, in px. */
const NEAR = 24;

export function answerTail(doc: Document) {
  let answer: { at: number; x: number; y: number } | null = null;
  // On its way down: heard before the timeline's own listener.
  const hear = (event: PointerEvent) => {
    if (event.target instanceof Element && event.target.closest(ASKS)) answer = { at: event.timeStamp, x: event.clientX, y: event.clientY };
  };
  doc.addEventListener("pointerdown", hear, true);
  return {
    /** Asked of a press on the conversation. */
    isTail: (event: PointerEvent): boolean =>
      answer !== null && event.timeStamp - answer.at <= ANSWER_HOLD_MS && Math.hypot(event.clientX - answer.x, event.clientY - answer.y) <= NEAR,
    dispose: () => doc.removeEventListener("pointerdown", hear, true),
  };
}
