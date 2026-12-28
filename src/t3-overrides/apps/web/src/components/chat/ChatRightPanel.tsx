// dummyPlane override of apps/web/src/components/chat/ChatRightPanel.tsx: the page's right panel as it is, with what its
// "Open a surface" menu offers in a started thread opened up. The page greys an entry that has nothing to show yet (Device and
// Side chat, which the gate refuses, are not listed: the patches of RightPanelTabs.tsx and ChatView.tsx):
// - Browser: dummyPlane's own (Windows) for a chat with a card, else the engine's where it can show (`t3/browserHere.ts`); not in
//   web access while dummyPlane's own is on, which shows on the PC alone;
// - Terminal: the page's session has no terminal scope and the proxy refuses `terminal.*`, so the page's own never opens. The
//   entry opens dummyPlane's terminals under the page, as the drawer's button does (`ChatTerminalDrawers.tsx`), where the
//   app frames the page and the thread is a chat with a card; elsewhere (web access) it stays off;
// - Pull request: with none on the thread or its branch, it asks for one (the page's own Link pull request dialog);
// - Linked items and Subagents: they open on the page's own empty panels, which say so (the first with its Link button).
import { parseScopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore, type ComponentProps } from "react";
import { ChatRightPanel as Upstream } from "t3-upstream:apps/web/src/components/chat/ChatRightPanel.tsx";
import { openLinkPullRequestDialog } from "~/components/pullRequest/LinkPullRequestDialog";
import { useRightPanelStore } from "~/rightPanelStore";

type Bridge = {
  subscribe: (listener: () => void) => () => void;
  terminalHere: (threadId: string) => boolean;
  terminal: (threadId: string, open: boolean) => void;
  subscribeBrowser: (listener: () => void) => () => void;
  browserHere: (threadId: string | null, engine: boolean) => boolean;
  browserWhy: () => string | undefined;
  opensFiles?: (open: (file: { environmentId: string; threadId: string; path: string; line?: number }) => void) => void;
};
const bridge = () => (window as unknown as { __dpBridge?: Bridge }).__dpBridge;
const never = () => () => undefined;
/** A file pressed on a chat's card opens here, as one pressed in a reply does. */
bridge()?.opensFiles?.(({ environmentId, threadId, path, line }) => useRightPanelStore.getState().openFile(scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId), path, line));
/** The agents (which threads have a card) and the browser's switch. */
const either = (heard: () => void) => {
  const off = [bridge()?.subscribe(heard), bridge()?.subscribeBrowser(heard)];
  return () => off.forEach((end) => end?.());
};

export function ChatRightPanel(props: ComponentProps<typeof Upstream>) {
  const threadRef = props.selectionScope ? parseScopedThreadKey(props.selectionScope) : null;
  const threadId = threadRef?.threadId ?? null;
  const terminalHere = useSyncExternalStore(bridge()?.subscribe ?? never, () => threadId !== null && bridge()?.terminalHere(threadId) === true);
  // The page hands `onAddSubagents` to a started thread alone: a new chat has nothing to link to yet.
  const browser = {
    browserAvailable: useSyncExternalStore(either, () => bridge()?.browserHere(threadId, props.browserAvailable) ?? props.browserAvailable),
    dpBrowserWhy: useSyncExternalStore(either, () => bridge()?.browserWhy()),
  };
  if (!threadRef || !props.onAddSubagents) return <Upstream {...props} {...browser} />;
  const panels = useRightPanelStore.getState;
  return (
    <Upstream
      {...props}
      {...browser}
      terminalAvailable={terminalHere}
      onAddTerminal={() => {
        bridge()?.terminal(threadRef.threadId, true);
      }}
      pullRequestAvailable
      onAddPullRequest={props.pullRequestAvailable ? props.onAddPullRequest : () => openLinkPullRequestDialog(threadRef)}
      pullRequestsAvailable
      onAddPullRequests={() => panels().open(threadRef, "pull-requests")}
      subagentsAvailable
      onAddSubagents={() => panels().open(threadRef, "subagents")}
    />
  );
}
