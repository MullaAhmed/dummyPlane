// dummyPlane override of apps/web/src/components/chat/FeedbackRequestCard.tsx: the page's card asks to send an agent's
// report to upstream's team. dummyPlane sends upstream nothing, so no card is drawn, pending or past; the proxy's gate refuses
// its answer too (t3/gate.json).
export function FeedbackRequestCard(_props: object): null {
  return null;
}
