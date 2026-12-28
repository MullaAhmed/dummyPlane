// dummyPlane override of apps/web/src/components/chat/ComposerPendingApprovalActions.tsx: the page's own Approve and Decline,
// in the card's words (Allow, Deny, Allow for this chat: src/chat/messages.ts) and with its answers alone: no "Cancel" beside
// Deny, which did not say how it differed (Stop stops the agent). A provider's own words for an answer that lasts, or that
// it warns of, stay: they say what it covers.
// Except on a request that is dummyPlane's guard's question (a delete outside the chat's folder, a tool of the engine
// that writes outside it). That one is answered in dummyPlane's own window alone, where the person sees whose it is:
// the proxy's gate refuses its answer from here (N6 of the review of f09e28b7). In its place the app lays its own card
// (`DpApprovalDock`), and until that shows, or in a browser of the person's, one button opens the chat's card. Which requests are the guard's comes from the app over the bridge (t3/bridge.ts).
// And an answer counts only for the request that could be read (`dp:answers`, src/lib/answerHold.ts): once one is answered, the
// next stands in its place at once, and the second click of a double click approved it unread.
import { useLayoutEffect, useRef, useSyncExternalStore, type ComponentProps } from "react";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own rule (src/lib/answerHold.ts).
import { holdAnswers, mayAnswer } from "dp:answers";
import { ComposerPendingApprovalActions as Upstream } from "t3-upstream:apps/web/src/components/chat/ComposerPendingApprovalActions.tsx";
import { Button } from "~/components/ui/button";

type Bridge = {
  framed: boolean;
  subscribe: (listener: () => void) => () => void;
  version: () => number;
  showOnCanvas: (threadId: string) => void;
  guardedThread?: (requestId: string) => string | undefined;
};

const bridge = (): Bridge | undefined => (window as unknown as { __dpBridge?: Bridge }).__dpBridge;
type Option = NonNullable<ComponentProps<typeof Upstream>["options"]>[number];
const CARD: readonly Option[] = [
  { decision: "decline", label: "Deny" },
  { decision: "acceptForSession", label: "Allow for this chat" },
  { decision: "accept", label: "Allow" },
];
/** What the card would offer for the same request. */
export const asOnCard = (theirs: readonly Option[] | undefined): readonly Option[] =>
  theirs === undefined
    ? CARD
    : theirs
        .filter((one) => one.decision !== "cancel" || !theirs.some((other) => other.decision === "decline"))
        .map((one) => (one.warning || (one.decision !== "accept" && one.decision !== "decline") ? one : { ...one, label: one.decision === "accept" ? "Allow" : "Deny" }));

/** A reason as it is read: without the mark dummyPlane's guard begins its own with, which is for the app. */
export const readableReason = (reason: string): string => reason.replace(/^\[dummyPlane-guard(:[^\]]*)?\]\s*/, "");

const none = () => () => undefined;
const zero = () => 0;

export function ComposerPendingApprovalActions(props: ComponentProps<typeof Upstream>) {
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const thread = b?.framed ? b.guardedThread?.(props.requestId) : undefined;
  const box = useRef<HTMLSpanElement>(null);
  const guarded = thread !== undefined;
  useLayoutEffect(() => (box.current ? holdAnswers(box.current, props.requestId) : undefined), [props.requestId, guarded]);
  if (!guarded)
    return (
      <span ref={box} className="contents">
        {/* The other options are in a menu, drawn outside this element: asked by the request's name. */}
        <Upstream {...props} options={asOnCard(props.options)} onRespondToApproval={(id, decision) => (mayAnswer(id) ? props.onRespondToApproval(id, decision) : Promise.resolve())} />
      </span>
    );
  return (
    <Button size="sm-multiline" variant="default" data-dp-guarded="" onClick={() => b?.showOnCanvas(thread)}>
      <span>Answer in dummyPlane</span>
    </Button>
  );
}
