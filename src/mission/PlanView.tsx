import { useId, useRef, useState } from "react";
import { useModelRouter } from "@/app/modelRouterSetting";
import { Button } from "@/components/ui/button";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { GeneratedText } from "@/openui/GeneratedText";
import { useNodes } from "@/store/nodes";
import { LANE, LANE_NAME, LANES_BOX } from "./laneLayout";
import { common, isLaneless, plannedLanes, type PlannedLane } from "./laneRows";
import { missionMessages } from "./messages";
import { NEW_AGENT, sameName, type Mission, type SubTask } from "./mission";
import { READING } from "./reading";
import { modelLabel } from "./router";
import { TaskFacts, withoutCurrentPhase } from "./TaskFacts";
import { subTaskModel } from "./teamModel";

/**
 * The plan, as the workflow the go-ahead starts (docs/fleet.md, "The mission panel"): each lane with who works in it and
 * the tasks it gets, one after another, each with its level, its model, its budget and what it waits for. What every task
 * of a lane has in common is said once, under the lane's name. The briefs are a press away, whole. A plan with no lane is
 * the list of its tasks.
 */
export function PlanView({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  const heading = useId();
  const [briefs, setBriefs] = useState(false);
  const block = useRef<HTMLElement>(null);
  // No key typed on its button reaches the canvas: Backspace would delete the node.
  useNativeKeyDown(block, () => undefined);
  const plan = mission.plan ?? [];
  const lanes = plannedLanes(mission);
  const laneless = isLaneless(lanes.map(({ lane }) => lane));
  return (
    <section ref={block} aria-labelledby={heading} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h3 id={heading} className={READING}>
          {t.planHeading}
          <span className="ml-2 text-xs font-normal text-dp-text-3 tabular-nums">{t.planSize(plan.length, lanes.filter(({ lane }) => lane.kind !== "solo").length)}</span>
        </h3>
        {plan.some((task) => task.brief.trim() !== "") && (
          <Button type="button" variant="ghost" size="xs" data-plan-briefs onClick={() => setBriefs(!briefs)} className="-mr-2 ml-auto font-normal text-dp-text-2 hover:text-dp-text">
            {briefs ? t.hideBriefs : t.showBriefs}
          </Button>
        )}
      </div>
      {mission.task && <GeneratedText text={mission.task} compact reading />}
      {laneless ? (
        <ol className="flex flex-col gap-2 rounded-lg border border-dp-line px-3 py-2 empty:hidden">
          {plan.map((task, i) => (
            <PlanRow key={i} nodeId={nodeId} mission={mission} task={task} who={whoOf(task, t)} waits={waitsOf(task, t)} brief={briefs} />
          ))}
        </ol>
      ) : (
        <ul data-plan-lanes aria-label={t.lanes.label} className={LANES_BOX}>
          {lanes.map((planned) => (
            <PlanLane key={planned.lane.name} nodeId={nodeId} mission={mission} planned={planned} briefs={briefs} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Who a task goes to: an agent the mission opens, or the linked one the plan names, and the group a new one joins. */
const whoOf = (task: SubTask, t: typeof missionMessages) => `${sameName(task.agent, NEW_AGENT) ? t.newAgent : task.agent}${task.group ? ` → ${task.group.name}` : ""}`;

/** The tasks it waits for, by title; nothing for one that starts with its lane. */
const waitsOf = (task: SubTask, t: typeof missionMessages) => (task.waitsFor && task.waitsFor.length > 0 ? t.waitsFor(task.waitsFor.join(", ")) : "");

function PlanLane({ nodeId, mission, planned: { lane, tasks }, briefs }: { nodeId: string; mission: Mission; planned: PlannedLane; briefs: boolean }) {
  const t = useMessages(missionMessages);
  const w = useMessages(fleetTypesMessages).workflow;
  const heading = useId();
  const name = lane.kind === "solo" ? t.lanes.solo : lane.name;
  // What its tasks all say is the lane's; a task says only what sets it apart.
  const who = common(tasks, (task) => whoOf(task, t));
  const phase = common(tasks, (task) => task.phase);
  const preset = common(tasks, (task) => task.preset?.id);
  const waits = tasks.length > 1 ? common(tasks, (task) => waitsOf(task, t)) : undefined;
  const [first] = tasks;
  const facts = [
    who ? (sameName(who.value, lane.name) ? t.linkedAgent : who.value) : "",
    lane.kind === "role" && lane.width !== undefined ? w.width(lane.width) : "",
    tasks.every((task) => task.role?.shared) ? w.shared : "",
    waits?.value ?? "",
  ];
  const said = withoutCurrentPhase(mission, { role: first.role, phase: phase?.value, preset: preset && first.preset });
  return (
    <li data-plan-lane={lane.name} className={LANE}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span id={heading} className={LANE_NAME} title={name}>
          {name}
        </span>
        <TaskFacts nodeId={nodeId} task={said} lead={facts} laneSaid wrap />
      </div>
      <ol aria-labelledby={heading} className="flex min-w-0 flex-col gap-1.5">
        {tasks.map((task, i) => (
          <PlanRow
            key={i}
            nodeId={nodeId}
            mission={mission}
            task={task}
            facts={{ ...task, ...(phase ? { phase: undefined } : {}), ...(preset ? { preset: undefined, role: undefined } : {}) }}
            who={who ? "" : whoOf(task, t)}
            waits={waits ? "" : waitsOf(task, t)}
            brief={briefs}
          />
        ))}
      </ol>
    </li>
  );
}

/** A task of the plan: its title, its level and model, its budget; then what it waits for and what sets it apart, and its brief once asked for. */
function PlanRow({ nodeId, mission, task, facts = task, who, waits, brief }: { nodeId: string; mission: Mission; task: SubTask; facts?: SubTask; who: string; waits: string; brief: boolean }) {
  const t = useMessages(missionMessages);
  return (
    <li data-plan-task={task.title} className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-dp-text" title={task.title}>
          {task.title}
        </span>
        {task.level && (
          <span className="shrink-0 text-dp-text-3">
            {t.level[task.level]}
            <TaskModel nodeId={nodeId} mission={mission} task={task} />
          </span>
        )}
        <span className="ml-auto shrink-0 text-dp-text-3">
          {who && `${who} · `}
          <span className="font-mono tabular-nums">
            {task.budgetMin} {t.min}
          </span>
        </span>
      </div>
      {/* Its lane is the name it stands under (a plan with no lane has none to say). */}
      <TaskFacts nodeId={nodeId} task={withoutCurrentPhase(mission, facts)} lead={[waits]} laneSaid />
      {brief && (
        <p data-plan-brief className="text-pretty whitespace-pre-line">
          {task.brief}
        </p>
      )}
    </li>
  );
}

/**
 * The model a sub-task's agent starts on at the go-ahead (`subTaskModel`): a linked agent's as its switch and model
 * stand, a new agent's as the mission's router does, Claude's levels or Settings' for a Codex team. It follows
 * Settings and the switches as they change.
 */
function TaskModel({ nodeId, mission, task }: { nodeId: string; mission: Mission; task: SubTask }) {
  useModelRouter((s) => s.on);
  useModelRouter((s) => s.levels);
  const model = useNodes(() => subTaskModel(nodeId, mission, task));
  return model ? <>{` · ${modelLabel(model)}`}</> : null;
}
