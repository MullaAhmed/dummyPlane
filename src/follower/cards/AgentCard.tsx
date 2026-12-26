import { lazy, Suspense } from "react";
import { MessageSquare, SquareTerminal } from "lucide-react";
import { plainText } from "@/agents/taskSummary";
import { Button } from "@/components/ui/button";
import type { Mission } from "@/mission/mission";
import { StatusPill } from "@/nodes/terminal/StatusPill";
import { cn } from "@/lib/utils";
import { isAsleep } from "@/nodes/types";
import { GeneratedText } from "@/openui/GeneratedText";
import { Markdown } from "@/openui/plainParts";
import { useStore } from "zustand";
import type { ChatEnd } from "../doc";
import { followerMessages } from "../messages";
import { mirrorStore } from "../mirror";
import { go } from "../route";
import { openChat, StandMark, StateRow, useStand } from "../state";
import { AgentActs } from "./AgentActs";
import { FleetAsks, PlanFacts } from "./FleetAsks";
import { Card, Missing } from "./NodeCard";
import { Scroller } from "./Scroller";
import { ActLine, Asks, Compose } from "./Talk";

const CardTerminal = lazy(() => import("../terminal/CardTerminal").then((m) => ({ default: m.CardTerminal })));

/**
 * An agent or a Fleet: where it stands, what it was asked, what it last reported, and the way to its chat, where the
 * person answers it. An agent in a terminal shows its screen while it runs, and the way to the same one large.
 */
export function AgentCard({ nodeId }: { nodeId: string }) {
  const t = followerMessages.agent;
  const stand = useStand(nodeId);
  const chat = useStore(mirrorStore, (s) => s.chats[nodeId]);
  if (!stand) return <Missing text={followerMessages.canvas.missingNode} />;
  const { payload, fleet, status, activity, threadId, pill } = stand;
  const waiting = pill.tone === "waiting";
  const task = plainText(payload?.task ?? "");
  const said = waiting && activity?.message ? plainText(activity.message) : "";
  const report = payload?.lastReport;
  const words = chat && chat.said.length > 0 ? chat : null;
  // A turn's failure is told as the chat's error or in its last words: once is enough.
  const failed = chat?.error ?? activity?.failed;
  const why = failed && !chat?.said.some(({ text }) => text.includes(failed)) ? failed : undefined;
  // A message takes the place of an answer, which the guard takes from the PC alone.
  const guarded = chat?.asks?.approvals.some((one) => one.guarded) ?? false;
  // Its screen, live, says all the rest; a Fleet's mission is read as its plan, its team and its questions.
  const runs = threadId === undefined && status.state === "running";
  const nothing = !words && !said && !chat && !why && !fleet?.mission && !task && !report;
  return (
    <Card
      mark={<StandMark stand={stand} />}
      name={stand.name}
      about={stand.work}
      waiting={waiting}
      className="bg-dp-terminal-head"
      end={
        <>
          <StatusPill status={status} activity={activity} report={report?.status} asleep={isAsleep(payload)} shell={payload?.agent === "shell"} word={pill} />
          <AgentActs nodeId={nodeId} stand={stand} />
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col [container-type:size]">
        {runs && !fleet?.mission ? (
          <Suspense fallback={<div data-terminal-body="" className="flex-1" />}>
            <CardTerminal nodeId={nodeId} name={stand.name} />
          </Suspense>
        ) : (
          <Scroller atEnd={words !== null && !report} className="flex flex-col gap-3 p-4 text-(length:--text-ui) leading-5">
            {nothing && <p className="m-auto text-dp-text-2">{threadId ? t.toRead : t.quiet}</p>}
            {words && <ChatWords chat={words} />}
            {why && <p className="rounded-md border border-dp-danger px-3 py-2 break-words whitespace-pre-line">{why}</p>}
            {!chat?.asks && (said || chat?.wants) && (
              <section className="rounded-md border border-dp-wait px-3 py-2">
                <h4 className="text-xs font-medium text-dp-wait">{t.asks}</h4>
                <p className="mt-1 break-words whitespace-pre-line">{said || chat?.wants}</p>
              </section>
            )}
            {fleet?.mission && <MissionFacts mission={fleet.mission} />}
            {task && !report && !words && <p className="break-words whitespace-pre-line text-dp-text-2">{task}</p>}
            {report && (
              <section data-generated="" className="min-w-0">
                <h4 className="mb-1 text-xs font-medium text-dp-text-2">{t.report}</h4>
                <GeneratedText text={report.ui ?? report.summary} reading />
              </section>
            )}
          </Scroller>
        )}
        {chat?.asks && <Asks nodeId={nodeId} asks={chat.asks} />}
        {fleet?.mission && <FleetAsks nodeId={nodeId} mission={fleet.mission} />}
        <ActLine nodeId={nodeId} />
      </div>
      <footer data-node-chrome="" className="flex min-h-11 shrink-0 items-end gap-2 border-t border-dp-line px-3 py-2 dp-chrome-text text-dp-text-2">
        {threadId ? (
          <>
            {guarded ? <span className="min-w-0 flex-1" /> : <Compose nodeId={nodeId} name={stand.name} />}
            <Button size="sm" variant="outline" onClick={() => openChat(threadId)} className="gap-1.5 text-(length:--text-ui) font-normal">
              <MessageSquare />
              {t.openChat}
            </Button>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate self-center">{runs ? "" : t.onPc}</span>
            {runs && (
              <Button size="sm" variant="outline" onClick={() => go({ page: null, terminalId: nodeId })} className="gap-1.5 text-(length:--text-ui) font-normal">
                <SquareTerminal />
                {t.openTerminal}
              </Button>
            )}
          </>
        )}
      </footer>
    </Card>
  );
}

/** The last words of a chat, as its card on the PC shows them. */
function ChatWords({ chat }: { chat: ChatEnd }) {
  return chat.said.map(({ who, name, text }, i) =>
    who === "agent" ? (
      <Markdown key={i} text={text} reading />
    ) : (
      <div key={i} className="max-w-[85%] self-end rounded-xl bg-dp-hover px-3 py-2 break-words whitespace-pre-line">
        {name && <p className="mb-0.5 text-xs text-dp-text-2">{name}</p>}
        {text}
      </div>
    ),
  );
}

/** A Fleet's mission: its goal, who works on it and what waits its turn. */
function MissionFacts({ mission }: { mission: Mission }) {
  const t = followerMessages.agent;
  const planned = mission.state === "plan" || mission.state === "lancement";
  const queued = planned ? 0 : (mission.queue?.length ?? 0);
  return (
    <section className="flex flex-col gap-2">
      {mission.task && (
        <div>
          <h4 className="text-xs font-medium text-dp-text-2">{t.mission}</h4>
          {/* Whole before the go-ahead: the yes is to all of it. */}
          <p className={cn("mt-1 break-words whitespace-pre-line", !planned && "line-clamp-4")}>{mission.task}</p>
        </div>
      )}
      {planned && <PlanFacts mission={mission} />}
      {mission.members.length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-medium text-dp-text-2">{t.team}</h4>
          {mission.members.map((member) => (
            <StateRow key={member.nodeId} nodeId={member.nodeId} />
          ))}
        </div>
      )}
      {queued > 0 && <p className="text-dp-text-2">{t.queue(queued)}</p>}
      {mission.summary && <GeneratedText text={mission.summaryUi ?? mission.summary} reading />}
    </section>
  );
}
