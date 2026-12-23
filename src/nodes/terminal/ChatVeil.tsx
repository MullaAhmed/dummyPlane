import { useMemo } from "react";
import { AGENTS } from "@/agents/catalog";
import { ChatBody } from "@/chat/ChatBody";
import type { ChatActions, ChatShown } from "@/chat/shown";
import { useChatShown } from "@/chat/useChatShown";
import { useSwitching } from "@/engine/viewSwitch";
import type { TerminalPayload } from "@/nodes/types";

/** Nothing it shows acts: the chat is in its terminal's hands now, and its words go nowhere. */
const STILL = new Proxy({} as ChatActions, {
  get: (_target, key) => (key === "then" ? undefined : () => Promise.resolve(undefined)),
});

/**
 * Over a chat that has just turned into its terminal view, until its CLI's prompt is up (`@/engine/viewSwitch`, `starting`):
 * its conversation as it stood, read only, in place of an empty terminal (for most of a second on a heavy kit, more on a
 * long transcript, 2026-12-23). Its terminal starts under it, the start card over it (`./BootCard`). Nothing in it can be
 * pressed or typed into.
 */
export function ChatVeil({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const switching = useSwitching(nodeId);
  if (switching?.to !== "terminal" || !switching.starting || !payload.chatAside) return null;
  return <Veil nodeId={nodeId} payload={payload} />;
}

function Veil({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  // Its chat's side as the chat had it: its thread, its visits.
  const asChat = useMemo((): TerminalPayload => ({ ...payload, engine: payload.chatAside }), [payload]);
  const shown = useChatShown(nodeId, payload.name || AGENTS[payload.agent].label, asChat);
  // Its link was let go with the switch: what it read is drawn all the same.
  const still = useMemo((): ChatShown => ({ ...shown, link: { state: "ready" } }), [shown]);
  return (
    <div data-chat-veil={nodeId} inert className="absolute inset-0 z-[5] flex min-h-0 flex-col bg-dp-surface">
      <ChatBody shown={still} actions={STILL} />
    </div>
  );
}
