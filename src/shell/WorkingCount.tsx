import { Button } from "@/components/ui/button";
import { useWorkspaceAgentCounts } from "@/agents/agentCounts";
import { showAgents } from "@/agents/agentsPanelState";
import { useMessages } from "@/i18n";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { Hint } from "./buttons";
import { shellMessages } from "./messages";

/**
 * The title bar's one status count: the agents at work on the canvas on screen, the ones the agents panel's
 * Working filter lists and counts (both read `agentStateOf`, Fleets in, plain shells never), so the bar and the
 * panel never disagree. It opens the panel on that filter. It is always there, 0 included, so it never has to be
 * looked for; at 0 its dot is the resting ring, as nothing is at work (StatusDot).
 * Its accessible name starts with the number it shows, "3 agents working" (WCAG 2.5.3 label in name); the
 * hint names what it counts.
 */
export function WorkingCount() {
  const t = useMessages(shellMessages).workingCount;
  const { working } = useWorkspaceAgentCounts();
  return (
    <Hint label={t.hint} side="bottom">
      <Button
        variant="ghost"
        size="xs"
        data-working-count
        aria-label={t.name(working)}
        onClick={() => showAgents("working")}
        className="gap-1.5 rounded-md px-1.5 font-mono font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
      >
        <StatusDot state={working > 0 ? "working" : "idle"} />
        {working}
      </Button>
    </Hint>
  );
}
