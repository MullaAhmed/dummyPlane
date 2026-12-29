import { useEffect, useRef } from "react";
import { createStore } from "zustand";
import type { ArrangeTarget } from "@/agents/arrangeAs";
import type { Point } from "@/agents/terminals";
import type { AgentId } from "@/ipc/pty";

/** Something a command asks a component on screen to do: edit a name, open its menu. */
export type UiRequest =
  | { kind: "renameWorkspace"; id: string }
  | { kind: "renameTerminal"; id: string }
  | { kind: "renameFleet"; id: string }
  /** The overnight run's dialog of a Fleet whose mission is being set up. */
  | { kind: "overnightRun"; id: string }
  /** The ＋ menu opened by a command, on one of its views; `at`, a scene point, is where its agent starts. */
  | { kind: "agentMenu"; view: "agents" | "options" | "ollama" | { install: AgentId }; at?: Point }
  /**
   * The list of the agents a "Start another agent" offers (src/agents/OtherAgentMenu.tsx), at `at`, a point of the window.
   * `place`, a scene point, is where the picked agent starts: the radial menu's press; none from the palette, where the
   * agent follows the pointer until a click on the canvas places it.
   */
  | { kind: "otherAgentMenu"; at: Point; place?: Point }
  | { kind: "savePreset" }
  /** `instant`: a command asked (the palette), the dialog shows at once; the indicator's click lets it fade in. */
  | { kind: "loops"; instant?: boolean }
  /**
   * The list of agents of a group's "Add an agent" (src/agents/GroupAgentMenu.tsx), at `at`, a point of the window: the agent
   * picked starts in the group `id`, in its free cell nearest `place` (a scene point) when one is given.
   */
  | { kind: "groupAgentMenu"; id: string; at: Point; place?: Point }
  /** The list of layouts of a "Choose a layout", at `at`, a point of the window. */
  | { kind: "arrangeMenu"; workspaceId: string; target: ArrangeTarget; at: Point }
  /** The chats the text selected in a terminal can go to (src/chat/terminal/AddToChatMenu.tsx), at `at`, a point of the window. */
  | { kind: "addToChat"; text: string; at: Point }
  /** Every closed canvas (src/shell/ClosedCanvases.tsx). */
  | { kind: "closedCanvases" }
  /** The picker of "Open a conversation" (src/agents/ConversationPicker.tsx); `at`, a scene point, is where its chat opens; `words`, what it searches first. */
  | { kind: "openConversation"; at?: Point; link?: true; words?: string; forChat?: string };

type RequestOf<K extends UiRequest["kind"]> = Extract<UiRequest, { kind: K }>;

const requestStore = createStore<{ request: UiRequest | null }>()(() => ({ request: null }));

/** How long a request waits for its component: the panel it opens mounts well within it. */
const EXPIRY_MS = 2000;
let expiry: ReturnType<typeof setTimeout> | undefined;

/** An unanswered request expires: it must not fire at some later mount. */
export function requestUi(request: UiRequest) {
  clearTimeout(expiry);
  requestStore.setState({ request });
  expiry = setTimeout(() => requestStore.setState({ request: null }), EXPIRY_MS);
}

export function pendingUiRequest(): UiRequest | null {
  return requestStore.getState().request;
}

/**
 * Answers the requests of `kind` this component handles: `handle` returns
 * true when the request is for it, which consumes it. A request made just
 * before the component mounts (the agents panel opened by the same command)
 * is answered on mount.
 */
export function useUiRequest<K extends UiRequest["kind"]>(kind: K, handle: (request: RequestOf<K>) => boolean, enabled = true) {
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    if (!enabled) return;
    const answer = () => {
      const { request } = requestStore.getState();
      if (request?.kind === kind && latest.current(request as RequestOf<K>)) requestStore.setState({ request: null });
    };
    answer();
    return requestStore.subscribe(answer);
  }, [kind, enabled]);
}
