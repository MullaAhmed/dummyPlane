import { offerCard } from "@/engine/offerCard";
import { memo, useState, useSyncExternalStore } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { continueAsChat, whyNotConvertible } from "@/engine/continueAsChat";
import { continueAsTerminal, whyNotTerminal } from "@/engine/continueAsTerminal";
import { chatStore } from "@/engine/chatStore";
import { engineMessages } from "@/engine/messages";
import { useSwitching } from "@/engine/viewSwitch";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { StatusDot } from "./StatusDot";

/** One part of the switch: the view it is in pressed, as the title bar's Canvas | Chat (`@/chat/ViewSwitch`). */
const SIDE =
  "relative after:absolute after:inset-x-0 after:-inset-y-1 flex h-5 items-center rounded-sm border border-transparent px-1.5 text-xs text-dp-text-2 outline-none transition-[background-color,color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-[background-color,color] hover:text-dp-text aria-[pressed=false]:hover:bg-dp-hover active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-dp-accent/70 aria-pressed:border-dp-line aria-pressed:bg-dp-pill-on aria-pressed:text-dp-text aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:text-dp-text-2 aria-disabled:hover:bg-transparent aria-disabled:active:!scale-100";

/** Whether `payload` is an agent with the two views: a Claude chat, one in terminal view, or an old Claude terminal with a conversation. */
export const hasTwoViews = (payload: TerminalPayload): boolean =>
  payload.agent === "claude" && !payload.oneShot && !payload.decider && (payload.engine !== undefined || Boolean(payload.sessionId));

/**
 * Chat | Terminal, on the header of an agent with both views: the one it is in pressed, the other a switch to it, greyed
 * with why when it cannot go now (at work, a question waiting, a mission's). One agent, two views of its conversation
 * (decision of 2026-12-22): the terminal view is its CLI as it is, on the same session (`@/engine/continueAsTerminal`).
 */
export const AgentViewSwitch = memo(function AgentViewSwitch({ nodeId, payload }: { nodeId: string; payload: TerminalPayload }) {
  const t = useMessages(engineMessages).terminal;
  const [switching, setSwitching] = useState(false);
  const inChat = payload.engine !== undefined;
  // Under way, from here or from elsewhere (the palette, the Chat view): the view it goes to shows pressed from the
  // press on, as it waits for a process to end, seconds at worst (`@/engine/viewSwitch`).
  const under = useSwitching(nodeId)?.to;
  const going = under ?? (switching ? (inChat ? "terminal" : "chat") : undefined);
  // Why not now, read again as the chat, its agent's work or its process change: drawn again only when the reason does,
  // not at each piece of text the chat streams.
  const reason = useSyncExternalStore(subscribeAll, () => (inChat ? whyNotTerminal(nodeId) : whyNotConvertible(nodeId)));
  const why = going ? t.why.busy : reason;
  // Its Remote Control ends with its terminal: said before it goes, not after.
  const hint = why ?? (inChat ? t.toTerminal : payload.remoteControl && payload.chatAside ? t.why.remoteEnds : t.toChat);
  const go = async () => {
    if (why) return;
    setSwitching(true);
    try {
      const done = inChat ? await continueAsTerminal(nodeId) : await continueAsChat(nodeId);
      const name = payload.name || payload.title;
      if (!done.ok) toastError(inChat ? t.failed(name) : t.failedBack(name), { error: done.why, ...offerCard("card" in done ? done.card : undefined) });
    } finally {
      setSwitching(false);
    }
  };
  const part = (label: string, here: boolean, to: "chat" | "terminal") =>
    going === to ? (
      // The view it goes to, pressed at once, and busy until the node has turned.
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={label} aria-pressed aria-busy className={cn(SIDE, "gap-1")} tabIndex={-1}>
            <StatusDot state="starting" />
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6} className="max-w-64">
          {to === "terminal" ? t.going.terminalHint : t.going.chatHint}
        </TooltipContent>
      </Tooltip>
    ) : here && !going ? (
      <button type="button" aria-label={label} aria-pressed className={SIDE} tabIndex={-1}>
        {label}
      </button>
    ) : (
      <Tooltip>
        <TooltipTrigger asChild>
          {/* Never `disabled`: a disabled button gets no pointer, so its reason would never show. */}
          <button type="button" aria-label={label} aria-pressed={false} aria-disabled={why ? true : undefined} className={SIDE} onClick={() => void go()}>
            {label}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6} className="max-w-64">
          {hint}
        </TooltipContent>
      </Tooltip>
    );
  return (
    <div role="group" aria-label={t.switch} data-agent-view={inChat ? "chat" : "terminal"} data-agent-view-going={going} className="flex shrink-0 items-center gap-0.5 rounded-md border border-dp-line p-px">
      {part(t.chat, inChat, "chat")}
      {part(t.terminal, !inChat, "terminal")}
    </div>
  );
});

/** Every store a switch's reason reads. */
function subscribeAll(listener: () => void): () => void {
  const stops = [chatStore.subscribe(listener), agentActivityStore.subscribe(listener), terminalStatusStore.subscribe(listener), nodesStore.subscribe(listener)];
  return () => stops.forEach((stop) => stop());
}
