import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { missionMessages } from "@/mission/messages";
import { NEW_AGENT, type LandRequest, type Mission, type SubTask } from "@/mission/mission";
import { act, notDone, useActOn } from "../acts";
import { planMark } from "../actWire";
import { followerMessages } from "../messages";

const words = followerMessages.fleet;
/** One that waits in the queue has no agent yet. */
type Planned = Omit<SubTask, "agent"> & Partial<Pick<SubTask, "agent">>;

/** Who a task goes to and what it waits for, in one line. */
function aboutTask({ agent, role, lane, preset, waitsFor }: Planned): string {
  const who = role?.name ?? lane ?? (!agent || agent === NEW_AGENT ? words.newAgent : agent);
  return [who, preset?.name, waitsFor?.length ? words.waitsFor(waitsFor) : ""].filter(Boolean).join(" · ");
}

/** The plan a go-ahead says yes to: each task, and what its agent will be asked, in full. */
export function PlanFacts({ mission }: { mission: Mission }) {
  const t = useMessages(missionMessages);
  const tasks: readonly Planned[] = [...(mission.plan ?? []), ...(mission.queue ?? [])];
  return (
    <div>
      <h4 className="mb-1 text-xs font-medium text-dp-text-2">{`${t.planHeading} · ${t.planSize(tasks.length, 0)}`}</h4>
      <ul className="flex flex-col divide-y divide-dp-line">
        {tasks.map((task) => (
          <li key={task.title}>
            <details className="py-1.5">
              <summary className="cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70">
                {task.title}
                <span className="block pl-4 text-xs text-dp-text-2">{aboutTask(task)}</span>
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
  const start = () => {
    setUnder(true);
    void act("goAhead", { nodeId, plan: planMark(mission) }).then(() => setUnder(false));
  };
  if (mission.state === "plan" || mission.state === "lancement")
    return (
      <div className="flex shrink-0 flex-col gap-2 border-t border-dp-line px-3 py-2">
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
  const answer = (yes: boolean) => {
    setUnder(true);
    void act("land", { nodeId, at: landing.at, yes }).then(() => setUnder(false));
  };
  return (
    <div role="group" aria-label={t.title(landing.target)} className="flex max-h-[70cqh] shrink-0 flex-col gap-1.5 overflow-y-auto border-t border-dp-line px-3 py-2 text-(length:--text-ui) leading-5">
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
        <Button size="sm" variant="ghost" disabled={under} onClick={() => answer(false)}>
          {t.notNow}
        </Button>
        <Button size="sm" disabled={under} onClick={() => answer(true)}>
          {t.land}
        </Button>
      </div>
    </div>
  );
}
