import { useState, useSyncExternalStore, type ReactNode } from "react";
import { SquareTerminal } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { Button } from "@/components/ui/button";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { showOnCanvas } from "./chatViewStore";
import { chatMessages } from "./messages";

/** Every store "Open as a chat"'s reason reads. */
function subscribeAll(listener: () => void): () => void {
  const stops = [agentActivityStore.subscribe(listener), terminalStatusStore.subscribe(listener), nodesStore.subscribe(listener)];
  return () => stops.forEach((stop) => stop());
}

/**
 * An agent that runs in a terminal, opened from the Chat view's list (`./list/terminalRows.ts`): it has no conversation
 * here, only its card. An old Claude terminal can go on as a chat, the same conversation ("Open as a chat",
 * `continueAsChat`), greyed with why when it cannot now; another CLI's has only the way to its card.
 */
export function TerminalAgentView({ nodeId, payload, menu, bar }: { nodeId: string; payload: TerminalPayload; menu: ReactNode; bar?: ReactNode }) {
  const t = useMessages(chatMessages).terminalAgent;
  const [going, setGoing] = useState(false);
  const meta = AGENTS[payload.agent];
  const name = payload.name || meta.label;
  const carriable = payload.agent === "claude" && Boolean(payload.sessionId);
  const reason = useSyncExternalStore(subscribeAll, () => (carriable ? whyNotConvertible(nodeId) : null));
  const why = going ? t.busy : reason;
  const carry = async () => {
    setGoing(true);
    try {
      const done = await continueAsChat(nodeId);
      if (!done.ok) toastError(t.failed(name), { error: done.why });
    } finally {
      setGoing(false);
    }
  };
  return (
    <section data-chat-view="" data-terminal-agent="" aria-label={name} className="dp-glass-strong dp-page flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-dp-line pr-2 pl-4 has-[>[data-list-toggle]]:pl-2">
        {menu}
        <meta.Icon aria-hidden className="size-4 shrink-0" />
        <h2 className="min-w-0 truncate text-sm font-medium text-dp-text">{name}</h2>
      </header>
      {bar}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 pb-12 text-center">
        <SquareTerminal aria-hidden className="size-5 text-dp-text-2" />
        <p role="status" className="text-(length:--text-ui) text-dp-text">
          {t.runs}
        </p>
        {carriable && why && <p className="max-w-80 text-xs text-dp-text-2">{why}</p>}
        <div className="flex items-center gap-2">
          {carriable && (
            <Button type="button" size="sm" aria-disabled={why ? true : undefined} className="aria-disabled:cursor-not-allowed aria-disabled:bg-dp-field aria-disabled:text-dp-text-3 aria-disabled:active:scale-100" onClick={() => (why ? undefined : void carry())}>
              {t.asChat}
            </Button>
          )}
          <Button type="button" size="sm" variant={carriable ? "ghost" : "default"} className={carriable ? "text-dp-text-2" : undefined} onClick={() => showOnCanvas(nodeId)}>
            {t.showOnCanvas}
          </Button>
        </div>
      </div>
    </section>
  );
}
