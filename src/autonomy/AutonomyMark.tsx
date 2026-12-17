import { isAgentCli } from "@/agents/capabilities";
import { useMessages } from "@/i18n";
import type { TerminalPayload } from "@/nodes/types";
import { Hint } from "@/shell/buttons";
import { autonomyMessages } from "./messages";

/**
 * "Auto" beside an autonomous agent's status pill, so the person sees at a glance which agents will not wait for them,
 * and "Decider" beside the Decider's name, its role read with its name as a Manager's badge is. Nothing on a plain
 * shell or command, nor on any other agent. Drawn as the Manager's badge is: a quiet outlined word.
 */
export function AutonomyMark({ payload }: { payload: TerminalPayload }) {
  const t = useMessages(autonomyMessages).mark;
  if (!isAgentCli(payload.agent)) return null;
  const decider = payload.decider === true;
  if (!decider && payload.autonomous !== true) return null;
  return (
    <Hint label={decider ? t.deciderHint : t.autoHint}>
      <span data-autonomy={decider ? "decider" : "auto"} className="shrink-0 rounded-sm border border-dp-line px-1.5 dp-chrome-text leading-5 text-dp-text-2">
        {decider ? t.decider : t.auto}
      </span>
    </Hint>
  );
}
