// dummyPlane override of apps/web/src/components/chat/FeedbackRequestCard.tsx: T3's card asks to send an agent's
// report to T3's team. dummyPlane sends T3 nothing, so no card is drawn, pending or past; the proxy's gate refuses
// its answer too (t3/gate.json).
export function FeedbackRequestCard(_props: object): null {
  return null;
}
