import { useWaitingElsewhere, type ElsewhereAgent } from "@/agents/waitingElsewhere";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { projectsOfNodes } from "@/ipc/db";
import { goToPlane } from "@/notifications/go";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { HintedButton } from "./buttons";
import { barMenuOffset } from "./layout";
import { shellMessages } from "./messages";

/** A row's click: its project opens (Rust names it if the map did not yet), then its workspace, on the agent. */
async function goToElsewhere(agent: ElsewhereAgent) {
  const projectId = agent.projectId ?? (await projectsOfNodes([agent.id]).catch(() => ({}) as Record<string, string>))[agent.id] ?? null;
  await goToPlane({ projectId, workspaceId: agent.workspaceId, nodeId: agent.id }, agent.name);
}

/**
 * Who waits for the user in a project not on screen: a chip in the title bar, beside the project picker, for as long
 * as one waits, whatever project is open (the home screen's bar too). The bottom-left notice lists the open project's
 * agents and this one every other's (`waitingElsewhere`), so a question asked in a project left behind is never lost.
 * It shows the dot and the count, its word on a wide enough window; its menu lists each agent, its question and its
 * project, the one waiting longest first, and a row opens that project on the agent.
 * The live region stays mounted: one that appears with its text is not announced.
 */
export function WaitingElsewhere() {
  const t = useMessages(shellMessages);
  const agents = useWaitingElsewhere();
  return (
    <div aria-live="polite" className="flex items-center">
      {agents.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <HintedButton
              hint={t.waitingElsewhere.hint}
              variant="ghost"
              size="xs"
              data-waiting-elsewhere
              aria-label={t.waitingElsewhere.name(agents.length)}
              className="animate-in fade-in-0 gap-1.5 rounded-md bg-dp-wait/15 px-1.5 font-mono font-normal tabular-nums text-dp-text duration-(--dp-dur) ease-(--dp-ease-out) hover:bg-dp-wait/25"
            >
              {/* The signature waiting dot, ringed, the one every place an agent waits shows: never the colour alone. */}
              <StatusDot state="waiting" />
              {agents.length}
              <span className="font-sans max-[1200px]:hidden">{t.waitingElsewhere.word}</span>
            </HintedButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={barMenuOffset(24)} className="w-80">
            <DropdownMenuLabel>{t.waitingElsewhere.heading}</DropdownMenuLabel>
            {agents.map((agent) => (
              <DropdownMenuItem key={agent.id} data-waiting-elsewhere-row onSelect={() => void goToElsewhere(agent).catch((error: unknown) => console.warn("waiting agent not reached", error))} className="items-start">
                <span className="flex h-5 shrink-0 items-center">
                  <StatusDot state="waiting" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{agent.decision ? t.waitingNotice.decision[agent.decision](agent.name) : t.waitingNotice.question(agent.name)}</span>
                  {/* Two lines of the question: untrusted plain text, shown as text. */}
                  {agent.message && <span className="line-clamp-2 block break-words text-(length:--text-ui) leading-5 text-dp-text-2">{agent.message}</span>}
                </span>
                <span data-project className="max-w-28 shrink-0 truncate font-mono text-xs leading-5 text-dp-text-3">
                  {agent.projectName ?? t.waitingElsewhere.unknownProject}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
