/** The marks that move for minutes on end (index.css): a chat at work, an agent waiting. */
const MARKS = new Set(["dp-turn", "dp-pulse", "dp-breath"]);

/**
 * Starts each of those marks at the page's time 0, so that all of them step in the same frames. Each frame that changes
 * under glass has its blur drawn again: three spinners out of step drew it three times as often, 837 ms of the GPU
 * process every 10 s against 427 in step (measured 2026-12-25). For the page's life.
 */
export function installInStep(doc: Document = document): () => void {
  const onStart = (event: AnimationEvent) => {
    if (!MARKS.has(event.animationName) || !(event.target instanceof Element)) return;
    for (const animation of event.target.getAnimations()) {
      if (MARKS.has((animation as CSSAnimation).animationName)) animation.startTime = 0;
    }
  };
  doc.addEventListener("animationstart", onStart, true);
  return () => doc.removeEventListener("animationstart", onStart, true);
}
