import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { INSTANT } from "@/lib/answerHold";
import { useAnswerHold } from "@/lib/useAnswerHold";
import { missionMessages } from "@/mission/messages";
import { NEW_AGENT, type LandRequest, type Mission, type SubTask } from "@/mission/mission";
import { nightRows } from "@/mission/nightRows";
import { useNodes } from "@/store/nodes";
import { act, notDone, useActOn } from "../acts";
import { planMark } from "../actWire";
import { followerMessages } from "../messages";

const words = followerMessages.fleet;
/** One that waits in the queue has no agent yet. */
type Planned = Omit<SubTask, "agent"> & Partial<Pick<SubTask, "agent">>;

/** Who a task goes to, how hard and how long it is, and what it waits for, in one line. */
function aboutTask({ agent, role, lane, preset, waitsFor, group, phase, level, budgetMin }: Planned, t: typeof missionMessages): string {
  const who = role?.name ?? lane ?? (!agent || agent === NEW_AGENT ? words.newAgent : agent);
  const facts = [group ? `${who} → ${group.name}` : who, phase, preset?.name, level && t.level[level], `${budgetMin} ${t.min}`, waitsFor?.length ? words.waitsFor(waitsFor) : ""];
  return facts.filter(Boolean).join(" · ");
}

/** How the mission runs once it is started, as the PC's own panel says it above the same button. */
function PlanSettings({ mission }: { mission: Mission }) {
  const t = useMessages(missionMessages);
  const { overnight, permission, flow, router, boardChoice } = mission;
  const board = useNodes((s) => {
    const record = boardChoice ? s.nodes[boardChoice] : undefined;
    return record?.kind === "kanban" ? record.payload.title : "";
  });
  const rows: [string, string][] = [
    ...(overnight ? nightRows(mission, t) : [[t.night.agents, t.settingsSummary(mission.maxAgents)] satisfies [string, string]]),
    [t.routerLabel, router === undefined ? words.routerFollows : router ? words.on : words.off],
    ...(flow?.phases.length ? [[t.phases.label, flow.phases.map(({ title }) => title).join(" → ")] satisfies [string, string]] : []),
    ...(boardChoice ? [[t.runOnBoard, boardChoice === "new" ? t.newBoard : board || words.itsBoard] satisfies [string, string]] : []),
  ];
  return (
    <div className="mb-3">
      <h4 className="mb-1 text-xs font-medium text-dp-text-2">{overnight ? t.night.title : t.settings}</h4>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-dp-text-2">{label}</dt>
            <dd className="min-w-0 break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {overnight && <p className="mt-1 text-xs text-dp-text-2">{t.overnight.permissionHelp[permission ?? "ask"]}</p>}
    </div>
  );
}

/** The plan a go-ahead says yes to: each task, and what its agent will be asked, in full. */
export function PlanFacts({ mission }: { mission: Mission }) {
  const t = useMessages(missionMessages);
  const tasks: readonly Planned[] = [...(mission.plan ?? []), ...(mission.queue ?? [])];
  return (
    <div>
      <PlanSettings mission={mission} />
      <h4 className="mb-1 text-xs font-medium text-dp-text-2">{`${t.planHeading} · ${t.planSize(tasks.length, 0)}`}</h4>
      <ul className="flex flex-col divide-y divide-dp-line">
        {tasks.map((task) => (
          <li key={task.title}>
            <details className="py-1.5">
              <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
                {task.title}
                <span className="block pl-4 text-xs text-dp-text-2">{aboutTask(task, t)}</span>
              </summary>
              <p className="mt-1 pl-4 break-words whitespace-pre-line text-dp-text-2">{task.brief}</p>
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a Fleet waits on the person for: the go-ahead of its plan, or its question to land. */
export function FleetAsks({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const [under, setUnder] = useState(false);
  const last = useActOn(nodeId);
  // The line under this says it already, when it was asked from here.
  const said = last?.act === "goAhead" && notDone(last) !== null;
  const starting = mission.state === "lancement" || under;
  const hold = useAnswerHold(JSON.stringify(mission.plan));
  const start = () => {
    setUnder(true);
    void act("goAhead", { nodeId, plan: planMark(mission) }).then(() => setUnder(false));
  };
  if (mission.state === "plan" || mission.state === "lancement")
    return (
      <div ref={hold} className="flex shrink-0 flex-col gap-2 border-t border-dp-line px-3 py-2">
        {mission.error && !said && <p className="max-h-20 overflow-y-auto text-xs break-words text-dp-text">{`${t.launchFailed.title}: ${mission.error}`}</p>}
        <Button size="sm" disabled={starting} onClick={start} className="self-end">
          {starting ? t.launching : t.launch}
        </Button>
      </div>
    );
  if (mission.landing) return <Land key={mission.landing.at} nodeId={nodeId} landing={mission.landing} />;
  return mission.amendment ? <p className="shrink-0 border-t border-dp-line px-3 py-2 text-xs text-dp-text-2">{words.amendment}</p> : null;
}

/** The window's own question, whole: which commits the person's branch would get, and how. */
function Land({ nodeId, landing }: { nodeId: string; landing: LandRequest }) {
  const t = useMessages(missionMessages).land;
  const [under, setUnder] = useState(false);
  const more = landing.count - landing.commits.length;
  const hold = useAnswerHold(landing.at);
  const answer = (yes: boolean) => {
    setUnder(true);
    void act("land", { nodeId, at: landing.at, yes }).then(() => setUnder(false));
  };
  return (
    <div ref={hold} role="group" aria-label={t.title(landing.target)} className="flex max-h-[70cqh] shrink-0 flex-col gap-1.5 overflow-y-auto border-t border-dp-line px-3 py-2 text-(length:--text-ui) leading-5">
      <p className="font-medium">{t.title(landing.target)}</p>
      <p className="text-dp-text-2">{t.body(landing.target, landing.count, landing.branch)}</p>
      {!landing.fastForward && <p className="text-dp-text-2">{t.moved(landing.target, landing.branch)}</p>}
      <ul className="max-h-24 shrink-0 overflow-y-auto font-mono text-xs text-dp-text-2">
        {landing.commits.map((line) => (
          <li key={line} className="truncate">
            {line}
          </li>
        ))}
        {more > 0 && <li>{t.more(more)}</li>}
      </ul>
      <div className="flex shrink-0 justify-end gap-2">
        <Button size="sm" variant="ghost" {...INSTANT} disabled={under} onClick={() => answer(false)}>
          {t.notNow}
        </Button>
        <Button size="sm" disabled={under} onClick={() => answer(true)}>
          {t.land}
        </Button>
      </div>
    </div>
  );
}
