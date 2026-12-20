import { useWorkingAgents, type WorkingAgent } from "@/agents/agentCounts";
import { canvasStore } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Figures } from "@/components/Figures";
import { useMessages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { goToPlane } from "@/notifications/go";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { HintedButton } from "./buttons";
import { barMenuOffset } from "./layout";
import { shellMessages } from "./messages";

/** A row's click: onto it where it stands, from another tab by its canvas first. */
function goTo(agent: WorkingAgent) {
  if (canvasStore.getState().nodeIds.includes(agent.nodeId)) return focusNode(agent.elementId ?? agent.nodeId);
  const workspaceId = nodesStore.getState().nodes[agent.nodeId]?.workspaceId;
  if (!workspaceId) return;
  void goToPlane({ projectId: projectsStore.getState().activeId, workspaceId, nodeId: agent.nodeId }, agent.name).catch((error: unknown) => console.warn("working agent not reached", error));
}

/**
 * The title bar's one status count: the agents at work on the canvas on screen, their sub-agents included, Fleets in,
 * plain shells never. Its menu lists those agents and no other, each with what it is on and for how long; every agent of
 * the project is the Agents panel's, on the rail. It is always there, 0 included, so it never has to be looked for; at 0
 * its dot is the resting ring, as nothing is at work (StatusDot). Its accessible name starts with the number it shows,
 * "3 agents working" (WCAG 2.5.3 label in name); the hint names what it counts.
 */
export function WorkingCount() {
  const t = useMessages(shellMessages).workingCount;
  const agents = useWorkingAgents();
  const working = agents.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <HintedButton
          hint={t.hint}
          variant="ghost"
          size="xs"
          data-working-count
          aria-label={t.name(working)}
          className="gap-1.5 rounded-md px-1.5 font-mono font-normal tabular-nums text-dp-text-2 hover:text-dp-text"
        >
          <StatusDot state={working > 0 ? "working" : "idle"} />
          {working}
        </HintedButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={barMenuOffset(24)} className="w-72">
        <DropdownMenuLabel>{t.heading}</DropdownMenuLabel>
        {working === 0 ? <p className="px-2 py-1.5 text-(length:--text-ui) text-dp-text-2">{t.none}</p> : <Rows agents={agents} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mounted with the open menu, so the clock ticks only then. */
function Rows({ agents }: { agents: readonly WorkingAgent[] }) {
  const t = useMessages(shellMessages).workingCount;
  const now = useNow(15_000);
  return agents.map((agent) => {
    const doing = agent.under ? t.under(agent.under) : agent.step;
    return (
      <DropdownMenuItem key={agent.id} data-working-row onSelect={() => goTo(agent)} className="items-start">
        <span className="flex h-5 shrink-0 items-center">
          <StatusDot state="working" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{agent.name}</span>
          {doing && <span className="block truncate text-(length:--text-ui) leading-5 text-dp-text-2">{doing}</span>}
        </span>
        {agent.since !== undefined && (
          <span className="shrink-0 text-xs leading-5 text-dp-text-2">
            <Figures text={formatDuration(now - agent.since)} />
          </span>
        )}
      </DropdownMenuItem>
    );
  });
}
