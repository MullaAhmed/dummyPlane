// dummyPlane override of apps/web/src/components/chat/ComposerPendingApprovalActions.tsx: the page's own Approve and Decline,
// except on a request that is dummyPlane's guard's question (a delete outside the chat's folder, a tool of the engine
// that writes outside it). That one is answered in dummyPlane's own window alone, where the person sees whose it is:
// the proxy's gate refuses its answer from here (N6 of the review of f09e28b7). In its place one button opens the
// chat's card. Which requests are the guard's comes from the app over the bridge (t3/bridge.ts).
import { useSyncExternalStore, type ComponentProps } from "react";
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
const none = () => () => undefined;
const zero = () => 0;

export function ComposerPendingApprovalActions(props: ComponentProps<typeof Upstream>) {
  const b = bridge();
  useSyncExternalStore(b?.subscribe ?? none, b?.version ?? zero);
  const thread = b?.framed ? b.guardedThread?.(props.requestId) : undefined;
  if (thread === undefined) return <Upstream {...props} />;
  return (
    <Button size="sm-multiline" variant="default" data-dp-guarded="" onClick={() => b?.showOnCanvas(thread)}>
      <span>Answer in dummyPlane</span>
    </Button>
  );
}
