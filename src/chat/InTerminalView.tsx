import { offerCard } from "@/engine/offerCard";
import { useState, type ReactNode } from "react";
import { SquareTerminal } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { Button } from "@/components/ui/button";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { engineMessages } from "@/engine/messages";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { AgentViewSwitch } from "@/nodes/terminal/AgentViewSwitch";
import type { TerminalPayload } from "@/nodes/types";
import { showOnCanvas } from "./chatViewStore";

/**
 * A chat in terminal view, in the Chat view: its agent goes on in its CLI on the canvas, so nothing is sent from here.
 * A banner says where it is, with the way back (`continueAsChat`) and the way to its card; the composer is off.
 */
export function InTerminalView({ nodeId, payload, menu, bar }: { nodeId: string; payload: TerminalPayload; menu: ReactNode; bar?: ReactNode }) {
  const t = useMessages(engineMessages).terminal;
  const [going, setGoing] = useState(false);
  const name = payload.name || AGENTS[payload.agent].label;
  const Icon = AGENTS[payload.agent].Icon;
  const why = going ? t.why.busy : whyNotConvertible(nodeId);
  const back = async () => {
    setGoing(true);
    try {
      const done = await continueAsChat(nodeId);
      if (!done.ok) toastError(t.failedBack(name), { error: done.why, ...offerCard(done.card) });
    } finally {
      setGoing(false);
    }
  };
  return (
    <section data-chat-view="" data-in-terminal="" aria-label={name} className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-dp-line pr-2 pl-4 has-[>[data-list-toggle]]:pl-2">
        {menu}
        <Icon aria-hidden className="size-4 shrink-0" />
        <h2 className="min-w-0 truncate text-sm font-medium text-dp-text">{name}</h2>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <AgentViewSwitch nodeId={nodeId} payload={payload} />
        </span>
      </header>
      {bar}
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 pb-12 text-center">
        <SquareTerminal aria-hidden className="size-5 text-dp-text-2" />
        <p role="status" className="text-(length:--text-ui) text-dp-text">
          {t.inTerminal}
        </p>
        {/* Why not now (its CLI at work, waiting, text typed in it), under the button that waits for it. */}
        {why && <p className="max-w-80 text-xs text-dp-text-2">{why}</p>}
        {!why && payload.remoteControl && <p className="max-w-80 text-xs text-dp-text-2">{t.why.remoteEnds}</p>}
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" aria-disabled={why ? true : undefined} className="aria-disabled:cursor-not-allowed aria-disabled:bg-dp-field aria-disabled:text-dp-text-3 aria-disabled:active:scale-100" onClick={() => (why ? undefined : void back())}>
            {t.backToChat}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="text-dp-text-2" onClick={() => showOnCanvas(nodeId)}>
            {t.showOnCanvas}
          </Button>
        </div>
      </div>
    </section>
  );
}
