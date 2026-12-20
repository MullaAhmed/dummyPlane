import { useWorkspaceAgentCounts } from "@/agents/agentCounts";
import { setAgentsPanel, useAgentsPanel } from "@/agents/agentsPanelState";
import { useMessages } from "@/i18n";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { HintedButton } from "./buttons";
import { shellMessages } from "./messages";

/**
 * The title bar's one status count, and the Agents panel's button: the number is the agents at work on the canvas on
 * screen (their sub-agents and Fleets in, plain shells never), and a click opens or shuts the panel, which lists every
 * agent of the project. It is always there, 0 included, so it never has to be looked for; at 0 its dot is the resting
 * ring, as nothing is at work (StatusDot). Its accessible name starts with the number it shows, "3 agents working"
 * (WCAG 2.5.3 label in name); the hint names what it counts.
 */
export function WorkingCount() {
  const t = useMessages(shellMessages).workingCount;
  const { working } = useWorkspaceAgentCounts();
  const open = useAgentsPanel((s) => s.open);
  return (
    <HintedButton
      hint={t.hint}
      variant="ghost"
      size="xs"
      data-working-count
      data-agents-toggle
      aria-label={t.name(working)}
      aria-expanded={open}
      onClick={() => setAgentsPanel(!open)}
      className="gap-1.5 rounded-md px-1.5 font-mono font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
    >
      <StatusDot state={working > 0 ? "working" : "idle"} />
      {working}
    </HintedButton>
  );
}
