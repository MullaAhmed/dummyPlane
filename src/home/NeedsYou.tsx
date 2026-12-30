import { useStore } from "zustand";
import { AGENTS } from "@/agents/catalog";
import { AgentMark } from "@/agents/marks/AgentMark";
import { Figures } from "@/components/Figures";
import { Button } from "@/components/ui/button";
import { chatStore } from "@/engine/chatStore";
import { useMessages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { cn } from "@/lib/utils";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { wordInk } from "@/nodes/terminal/pill";
import { goToPlane } from "@/notifications/go";
import { useActivities } from "@/store/agentActivity";
import { sessionOf, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { textQuestionsStore } from "@/store/textQuestions";
import { askOf } from "./asks";
import type { HomeAgent } from "./homeView";
import { homeMessages } from "./messages";

export const goToAgent = (agent: HomeAgent) => void goToPlane({ projectId: agent.projectId, workspaceId: agent.workspaceId, nodeId: agent.id }, agent.name);

/** One agent that needs the person: who, what it asks in its own words, since when, and the one button that leads there. */
function NeedsRow({ agent, project }: { agent: HomeAgent; project: string | null }) {
  const t = useMessages(homeMessages).needs;
  const status = useStore(terminalStatusStore, (s) => s.statuses[agent.id]);
  const activity = useActivities()[agent.id];
  const report = useNodes((s) => sessionOf(s.nodes[agent.id])?.lastReport);
  const chat = useStore(chatStore, (s) => s.chats[agent.id]);
  const textAsk = useStore(textQuestionsStore, (s) => s.asks[agent.id]);
  const failed = agent.tone === "failed";
  const ask = askOf({ failed, status, activity, report, chat, textAsk });
  const when = agent.since === undefined ? undefined : (failed ? t.at : t.since)(formatClock(agent.since, Date.now()));
  const word = t.go[ask.go];
  return (
    <li data-agent={agent.id} className="grid grid-cols-[auto_auto_minmax(0,11rem)_minmax(0,1fr)_auto_auto] items-center gap-x-3 py-3 @3xl:grid-cols-[auto_auto_minmax(0,15rem)_minmax(0,1fr)_auto_auto]">
      <StatusDot state={DOT_OF_TONE[agent.tone]} />
      <AgentMark agent={agent.cli} className="size-4 shrink-0" />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-dp-text" title={agent.name}>
          {agent.name}
          <span className="sr-only">, {AGENTS[agent.cli].label}</span>
        </p>
        {agent.task && (
          <p data-task className="truncate text-xs text-dp-text-2" title={agent.task}>
            {agent.task}
          </p>
        )}
        {project && (
          <p data-project className="truncate text-xs text-dp-text-2" title={project}>
            {project}
          </p>
        )}
      </div>
      <div className="min-w-0 px-1">
        <p data-head className={cn("text-xs font-medium", wordInk(agent.tone))}>
          {ask.head}
        </p>
        {ask.words && (
          <p data-words className={cn("mt-0.5 line-clamp-2 text-(length:--text-ui) break-words text-dp-text", ask.code && "font-mono text-xs leading-5")} title={ask.words}>
            {ask.words}
          </p>
        )}
      </div>
      <span data-when className="text-xs whitespace-nowrap text-dp-text-2">
        {when && <Figures text={when} />}
      </span>
      <Button type="button" variant="secondary" size="sm" aria-label={t.goTo(word, agent.name)} onClick={() => goToAgent(agent)} className="min-w-20">
        {word}
      </Button>
    </li>
  );
}

/** Who needs the person, in Home's order (`readHome`). The project is said once there are several. */
export function NeedsYou({ agents, several, labelledBy }: { agents: readonly HomeAgent[]; several: boolean; labelledBy: string }) {
  return (
    <ul data-home-card="needs-you" aria-labelledby={labelledBy} className="@container divide-y divide-dp-line rounded-xl border border-dp-line bg-dp-card px-4">
      {agents.map((agent) => (
        <NeedsRow key={agent.id} agent={agent} project={several ? agent.projectName : null} />
      ))}
    </ul>
  );
}
