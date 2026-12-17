import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useStore } from "zustand";
import { STEP_COLOR } from "@/canvas/overlay/timeline";
import { Figures } from "@/components/Figures";
import { STEP_LOOK } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { useActivities } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { seatHeld } from "./active";
import { AgentRows, GoneRow, PastRow } from "./AgentRow";
import { laneAtWork } from "./caps";
import { groupIn, GroupRows } from "./GroupRows";
import { HandOffLine } from "./HandOffLine";
import { LANE, LANE_NAME, LANES_BOX } from "./laneLayout";
import { atHandOffLimit, inOrder, isLaneless, laneRows, type LaneRow } from "./laneRows";
import { sameLane, type LaneTask } from "./lanes";
import { useMissionLive } from "./liveSignal";
import { missionMessages } from "./messages";
import type { Mission } from "./mission";
import { QueueBox, QueueList, QueueRow } from "./QueueList";
import { groupsOf } from "./sharedGroups";
import { HINTED_WORD } from "./TaskFacts";

/**
 * A mission at work, by lane (docs/design/fleets.md, "Role lanes and hand-off"): each lane's agents and what they are on,
 * then what waits in it and what is in, as counts whose titles are a press away. What cannot wait to be opened stands in
 * view: a blocked agent's question, a task handed over, the next task of a lane nobody works in and why it has not started.
 * A mission with no lane (all one-off tasks, as every Generic one saved before lanes) keeps its plain rows.
 */
export function LanesView({ nodeId, mission }: { nodeId: string; mission: Mission }) {
  const t = useMessages(missionMessages);
  // The agents' states follow their activity and their processes, the seats held the live signal; their times, the clock.
  useActivities();
  useMissionLive();
  useStore(terminalStatusStore, (s) => s.statuses);
  const now = useNow(15_000);
  const block = useRef<HTMLDivElement>(null);
  // No key typed on a lane's button reaches the canvas: Backspace would delete the node.
  useNativeKeyDown(block, () => undefined);
  const rows = laneRows(mission);
  const queue = mission.queue ?? [];
  if (isLaneless(rows.map((row) => row.lane))) {
    return (
      <div ref={block} data-laneless className="flex flex-col gap-3 rounded-lg border border-dp-line px-3 py-2 empty:hidden">
        <AgentRows nodeId={nodeId} mission={mission} members={mission.members} now={now} flat />
        {queue.length > 0 && <QueueBox nodeId={nodeId} mission={mission} tasks={queue} />}
      </div>
    );
  }
  return (
    <div ref={block}>
      <ul data-lanes aria-label={t.lanes.label} className={LANES_BOX}>
        {rows.map((row) => (
          <Lane key={row.lane.name} nodeId={nodeId} mission={mission} row={row} now={now} />
        ))}
      </ul>
    </div>
  );
}

function Lane({ nodeId, mission, row, now }: { nodeId: string; mission: Mission; row: LaneRow; now: number }) {
  const t = useMessages(missionMessages);
  const [open, setOpen] = useState(false);
  const heading = useId();
  const details = useId();
  const { lane, live, gone, queued, shown, past, handedOn } = row;
  const running = mission.state === "en_cours";
  const solo = lane.kind === "solo";
  const name = solo ? t.lanes.solo : lane.name;
  const atWork = running && !solo ? laneAtWork(nodeId, mission, lane.name) : undefined;
  const held = atWork ? atWork.members.length + atWork.coming : 0;
  const groups = lane.kind === "role" ? groupsOf(mission).filter((group) => sameLane(group.key.role, lane.name)) : [];
  // What the button opens: the waiting tasks not in view already, and what the lane went through.
  const waiting = queued.filter((task) => !shown.includes(task));
  const groupsIn = groups.filter(groupIn);
  const hasDetails = waiting.length + past.length + gone.length + groupsIn.length + handedOn.length > 0;
  const figures = figuresOf(row, mission, t);
  // A lane with nothing under way nor to come: what it did, in a line, until its button opens it whole.
  const over = live.length === 0 && shown.length === 0 && !open ? inOrder(lane.tasks).map((task) => task.title).join(", ") : "";
  const words = (
    <span className="min-w-0">
      {figures.map((figure, i) => (
        <Fragment key={figure.key}>
          {i > 0 && " "}
          {/* A figure keeps its word, and the dot after it: a narrow column breaks between two of them. */}
          <span data-lane-count={figure.key} className="whitespace-nowrap">
            <span className={figure.tone}>
              <Figures text={figure.text} />
            </span>
            {i < figures.length - 1 && " ·"}
          </span>
        </Fragment>
      ))}
    </span>
  );
  return (
    <li data-lane={lane.name} data-lane-kind={lane.kind} className={LANE}>
      <div className="flex min-w-0 flex-col items-start gap-0.5">
        {/* The track follows the name, or goes under one that leaves it no room. */}
        <div className="flex w-full flex-wrap items-center gap-x-2">
          <span id={heading} className={LANE_NAME} title={name}>
            {name}
          </span>
          {!solo && <LaneTrack tasks={lane.tasks} />}
        </div>
        {/* A role with a cap. A lane the plan named is one agent wide: its one row says it. */}
        {atWork && lane.kind === "role" && lane.width !== undefined && (held > 0 || queued.length > 0) && (
          <Hint label={t.lanes.atWorkHint} side="bottom">
            <span data-lane-width tabIndex={0} className={cn(held >= lane.width ? "text-dp-text" : "text-dp-text-3", HINTED_WORD)}>
              <Figures text={t.lanes.atWork(held, lane.width)} />
            </span>
          </Hint>
        )}
        {hasDetails ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-lane-open
            aria-expanded={open}
            aria-controls={details}
            onClick={() => setOpen(!open)}
            // Its words on the name's edge, its hover surface out into the padding.
            className="-my-0.5 -ml-2 h-auto min-h-6 max-w-[calc(100%+0.5rem)] justify-start text-left font-normal whitespace-normal text-dp-text-2 hover:text-dp-text"
          >
            {words}
            <span className="sr-only">{t.lanes.of(name)}</span>
            <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 text-dp-text-3 transition-transform duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none", open && "rotate-180")} />
          </Button>
        ) : (
          figures.length > 0 && words
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <AgentRows nodeId={nodeId} mission={mission} members={live} now={now} labelledBy={heading} />
        {shown.length > 0 && (
          <ol data-lane-shown className="flex flex-col gap-1.5">
            {shown.map((task) => {
              const next = running && row.idle && task === queued[0];
              const word = !running ? t.lanes.lists.notStarted : next ? t.lanes.next : t.lanes.lists.queued;
              return <QueueRow key={task.title} nodeId={nodeId} mission={mission} task={task} laneSaid next={next} word={word} why={next ? (seatHeld(nodeId, task.title) ? t.lanes.starting : t.lanes.seat) : undefined} />;
            })}
          </ol>
        )}
        {over && (
          <p data-lane-over className="truncate text-dp-text-3" title={over}>
            {over}
          </p>
        )}
        <GroupRows nodeId={nodeId} mission={mission} groups={groups.filter((group) => !groupIn(group))} who={groups.length > 1} />
        {hasDetails && open && (
          <div id={details} data-lane-details className="flex flex-col gap-2">
            {waiting.length > 0 && (
              <LaneList title={running ? t.lanes.lists.queued : t.lanes.lists.notStarted} list="queue">
                <QueueList nodeId={nodeId} mission={mission} tasks={waiting} laneSaid />
              </LaneList>
            )}
            {past.length + gone.length + groupsIn.length > 0 && (
              <LaneList title={t.lanes.lists.earlier} list="earlier">
                <ul className="flex flex-col gap-1 empty:hidden">
                  {past.map(({ member, task }) => (
                    <PastRow key={`${member.name}-${task.task}`} member={member} past={task} />
                  ))}
                  {gone.map((member) => (
                    <GoneRow key={member.nodeId || member.name} mission={mission} member={member} now={now} />
                  ))}
                </ul>
                <GroupRows nodeId={nodeId} mission={mission} groups={groupsIn} who />
              </LaneList>
            )}
            {handedOn.length > 0 && (
              <LaneList title={t.lanes.lists.handedOn} list="handed-on">
                <ul className="flex flex-col gap-1">
                  {handedOn.map(({ title, handoff }) => (
                    <li key={`${title}-${handoff.at}`} data-handed-on={title} className="flex flex-col gap-0.5">
                      <span className="truncate" title={title}>
                        {title}
                      </span>
                      <HandOffLine direction="out" handoffs={[handoff]} />
                    </li>
                  ))}
                </ul>
              </LaneList>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** One of the lists a lane's button opens, under its word. */
function LaneList({ title, list, children }: { title: string; list: string; children: ReactNode }) {
  return (
    <section aria-label={title} data-lane-list={list} className="flex flex-col gap-1">
      <span className="text-dp-text-3">{title}</span>
      {children}
    </section>
  );
}

/** A task's segment: an agent's step in the same state, the wait tone for one that waits on a decision. */
const TRACK = {
  merged: { step: "fait", color: STEP_COLOR.fait },
  reported: { step: "en_cours", color: STEP_COLOR.fait },
  working: { step: "en_cours", color: STEP_COLOR.en_cours },
  waiting: { step: "a_venir", color: STEP_COLOR.a_venir },
  blocked: { step: "echec", color: "var(--dp-wait)" },
  failed: { step: "echec", color: STEP_COLOR.echec },
} as const;

/**
 * The lane drawn as what it is, a line of tasks: a segment for each, in the marks of an agent's steps (`STEP_LOOK`). In,
 * a thin one; under way, a thicker one; to come, dashed; blocked or failed, ending on a stop. The figures say it in words.
 */
function LaneTrack({ tasks }: { tasks: readonly LaneTask[] }) {
  const line = inOrder(tasks);
  if (line.length === 0) return null;
  return (
    <span aria-hidden data-lane-track className="flex min-h-2 flex-wrap items-center gap-x-0.5 gap-y-1.5 py-1">
      {line.map((task, i) => (
        <span key={i} data-track={task.status} className={STEP_LOOK[TRACK[task.status].step]} style={{ color: TRACK[task.status].color }} />
      ))}
    </span>
  );
}

/** A lane's figures, each with its word, a 0 left out: what waits, what is in, and what its agents' rows do not show. */
function figuresOf({ lane, queued, past, gone, handedOn }: LaneRow, mission: Mission, t: typeof missionMessages): { key: string; text: string; tone?: string }[] {
  const ended = (status: "bloque" | "echec") => past.filter(({ task }) => task.status === status).length + gone.filter((member) => !member.handedTo && member.report?.status === status).length;
  const w = t.lanes;
  const figures: { key: string; count: number; word: (count: number) => string; tone?: string }[] = [
    { key: "queued", count: queued.length, word: mission.state === "terminee" ? w.notStarted : w.queued, tone: queued.some((task) => atHandOffLimit(task.handoffs)) ? "text-dp-wait" : undefined },
    { key: "toMerge", count: lane.counts.reported, word: w.toMerge },
    { key: "merged", count: lane.counts.merged, word: w.merged },
    { key: "failed", count: ended("echec"), word: w.failed },
    { key: "blocked", count: ended("bloque"), word: w.blocked },
    { key: "reassigned", count: gone.filter((member) => member.handedTo !== undefined).length, word: w.reassigned },
    { key: "handedOn", count: handedOn.length, word: w.handedOn },
  ];
  return figures.filter((figure) => figure.count > 0).map(({ key, count, word, tone }) => ({ key, text: word(count), tone }));
}
