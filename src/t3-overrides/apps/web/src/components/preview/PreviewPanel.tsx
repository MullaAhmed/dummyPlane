// dummyPlane override of apps/web/src/components/preview/PreviewPanel.tsx: while dummyPlane's own browser is on
// (Windows, its switch on), the right panel keeps the page's place, width, resize edge and close button, and in place of the page's
// browser (the engine's tab, streamed) holds an empty slot. The app lays its own browser over it, its tabs, address bar
// and native view (src/chat/client/FramedBrowser.tsx), where the page says the slot is (t3/panelSlot.ts): one browser,
// no engine tab loading behind it. Off, or outside the app: the page's own panel, as upstream.
import { type ComponentProps, useEffect, useRef, useSyncExternalStore } from "react";
import { PreviewPanel as Upstream } from "t3-upstream:apps/web/src/components/preview/PreviewPanel.tsx";

import { PreviewPanelShell } from "./PreviewPanelShell";

type Bridge = {
  browserNative?: () => boolean;
  subscribeBrowser?: (heard: () => void) => () => void;
  watchBrowserSlot?: (slot: HTMLElement, threadId: string, visible: boolean) => () => void;
};

const bridge = (): Bridge | undefined => (window as unknown as { __dpBridge?: Bridge }).__dpBridge;
const none = () => () => undefined;

function useBrowserNative(): boolean {
  const on = bridge();
  return useSyncExternalStore(on?.subscribeBrowser ?? none, () => on?.browserNative?.() ?? false);
}

/** The box the app's browser is laid over. It starts beside the panel's resize edge, which stays above it. */
function NativeSlot({ threadId, visible }: { threadId: string; visible: boolean }) {
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = slot.current;
    const watch = bridge()?.watchBrowserSlot;
    if (!element || !watch) return;
    return watch(element, threadId, visible);
  }, [threadId, visible]);
  return <div ref={slot} data-dp-browser-slot="" className="ml-2 min-h-0 min-w-0 flex-1 any-pointer-coarse:ml-3" />;
}

export function PreviewPanel(props: ComponentProps<typeof Upstream>) {
  const native = useBrowserNative();
  if (!native) return <Upstream {...props} />;
  return (
    <PreviewPanelShell mode={props.mode}>
      <NativeSlot threadId={props.threadRef.threadId} visible={props.visible} />
    </PreviewPanelShell>
  );
}
