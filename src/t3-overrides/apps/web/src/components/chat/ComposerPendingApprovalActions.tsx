// dummyPlane override of apps/web/src/components/chat/ComposerPendingApprovalActions.tsx: the card's answers as the card
// draws them (src/chat/ApprovalCard.tsx), all in sight: Deny, Allow for this chat, Allow, in the card's words
// (src/chat/messages.ts), the quiet ones filled with no edge. No "Cancel" beside Deny, which did not say how it differed
// (Stop stops the agent), and no menu that hid an answer. A provider's own words for an answer that lasts, or that it
// warns of, stay: they say what it covers.
// Except on a request that is dummyPlane's guard's question (a delete outside the chat's folder, a tool of the engine
// that writes outside it). That one is answered in dummyPlane's own window alone, where the person sees whose it is:
// the proxy's gate refuses its answer from here (N6 of the review of f09e28b7). In its place the app lays its own card
// (`DpApprovalDock`), and until that shows, or in a browser of the person's, one button opens the chat's card. Which requests are the guard's comes from the app over the bridge (t3/bridge.ts).
// And an answer counts only for the request that could be read (`dp:answers`, src/lib/answerHold.ts): once one is answered, the
// next stands in its place at once, and the second click of a double click approved it unread.
import { useLayoutEffect, useRef, useSyncExternalStore, type ComponentProps } from "react";
import { TriangleAlertIcon } from "lucide-react";
// @ts-expect-error resolved by t3/vite.config.ts: the app's own rule (src/lib/answerHold.ts).
import { holdAnswers, mayAnswer } from "dp:answers";
import type { ComposerPendingApprovalActions as Upstream } from "t3-upstream:apps/web/src/components/chat/ComposerPendingApprovalActions.tsx";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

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

/** Where an answer stands, as on the card: the No first, the Yes last, any other between them. */
const place = (one: Option): number => (one.decision === "decline" || one.decision === "cancel" ? 0 : one.decision === "accept" ? 2 : 1);
export const inCardOrder = (options: readonly Option[]): readonly Option[] => [...options].sort((a, b) => place(a) - place(b));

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
  if (!guarded) {
    const shut = props.disabled || props.isResponding || !props.canRespond;
    return (
      <span ref={box} className="contents">
        {inCardOrder(asOnCard(props.options)).map((option) => {
          const button = (
            <Button
              key={option.decision}
              size="sm-multiline"
              variant={option.decision === "accept" ? "default" : "secondary"}
              className={option.decision === "accept" ? "dp-text-ui" : "bg-foreground/[0.09] dp-text-ui hover:bg-foreground/15 "}
              disabled={shut}
              aria-description={option.warning}
              onClick={() => {
                if (!shut && mayAnswer(props.requestId)) void props.onRespondToApproval(props.requestId, option.decision);
              }}
            >
              {option.warning ? <TriangleAlertIcon className="size-3 shrink-0" /> : null}
              <span>{option.label}</span>
            </Button>
          );
          return option.warning ? <SharedTooltipTrigger key={option.decision} render={button} label={option.warning} /> : button;
        })}
      </span>
    );
  }
  return (
    <Button size="sm-multiline" variant="default" data-dp-guarded="" onClick={() => b?.showOnCanvas(thread)}>
      <span>Answer in dummyPlane</span>
    </Button>
  );
}
