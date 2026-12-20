import { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { Button } from "@/components/ui/button";
import type { TerminalPayload } from "@/nodes/types";
import { useRestarting, type TerminalStatus } from "@/store/terminalStatus";
import { resumeOfferOf } from "./pill";
import { canResume } from "./launch";
import { relaunchTerminal } from "./registry";
import { restartByHand } from "./restartByHand";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";

/**
 * Floating card over a stopped terminal, or over a shell
 * whose Claude exited (`left`): the click brings the agent back in a fresh process.
 * Not while it is being started again: its old process's exit is no stop to
 * offer a restart for, and a click would start a second one.
 */
export function ResumeCard(props: { nodeId: string; payload: TerminalPayload; status: TerminalStatus; left?: boolean }) {
  const { nodeId, payload, status, left = false } = props;
  const t = useMessages(nodesMessages).resumeCard;
  const [dismissed, setDismissed] = useState(false);
  const restarting = useRestarting(nodeId);
  const offer = resumeOfferOf(status, canResume(payload), left);

  // Hidden for this stop only: the next one shows the card again.
  useEffect(() => {
    if (!offer) setDismissed(false);
  }, [offer]);

  if (!offer || dismissed || restarting) return null;
  const resume = offer === "resume";
  return (
    <div className="dp-solid-ground absolute inset-x-3 top-3 z-10 flex items-center gap-2 rounded-lg border border-dp-line bg-dp-surface px-3 py-2 dp-chrome-text shadow-dp">
      {/* The whole text is the button: a row, so no press scale; its hover fill reaches past the text, which stays in place. */}
      <Button
        type="button"
        variant="ghost"
        className="-my-1 -ml-1.5 h-auto min-w-0 flex-1 justify-start gap-2 rounded-md px-1.5 py-1 text-left text-[length:inherit] font-normal whitespace-normal active:scale-100"
        onClick={() => void restartByHand(nodeId, (now) => relaunchTerminal(nodeId, now, resume && canResume(now) ? "resume" : "new"))}
      >
        <History className="size-4 shrink-0 text-dp-accent-ink" />
        <span className="min-w-0">
          <span className="block font-medium text-dp-text">
            {resume ? t.resumeTitle : t.relaunchTitle}
          </span>
          <span className="block truncate text-dp-text-2">
            {left ? t.leftHint(AGENTS[payload.agent].label, AGENTS[payload.agent].binary) : resume ? t.resumeHint : payload.oneShot ? t.oneShotHint : t.relaunchHint}
          </span>
        </span>
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t.hide} className="rounded-md text-dp-text-2 hover:text-dp-text" onClick={() => setDismissed(true)}>
        <X className="size-4" />
      </Button>
    </div>
  );
}
