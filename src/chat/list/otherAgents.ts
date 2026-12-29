/**
 * The agents of the canvases that are no chat, for the Chat view's list (t3/agentRows.ts): an agent that runs in a
 * terminal (`./terminalRows.ts`) and each Fleet, one row. They come from the app alone: the engine knows nothing of
 * them. Each says its state in its pill's own words.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AGENTS } from "@/agents/catalog";
import { MARKS } from "@/agents/marks/paths";
import { currentPalette } from "@/app/theme";
import { messages } from "@/i18n";
import { missionMessages } from "@/mission/messages";
import { morningShown } from "@/mission/morning";
import { missionWord } from "@/nodes/fleet/FleetStatusPill";
import { pillActivity, pillOf, type Pill, type PillTone } from "@/nodes/terminal/pill";
import { DOT_OF_TONE, type DotState } from "@/nodes/terminal/StatusDot";
import { isAsleep, type TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import type { NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { Workspace } from "@/store/workspaces";
import { doingOf } from "./doing";
import { listedTerminal } from "./terminalRows";

export interface OtherAgent {
  /** Its node's id. */
  id: string;
  name: string;
  /** Its CLI's name, and its mark as markup: the page draws it as it is. */
  cli: string;
  mark: string;
  state: string;
  tone: PillTone;
  /** The dot its card shows for that state: the row's first mark. */
  dot: DotState;
  doing?: string;
  /** The node of the agent that spawned it. */
  parent?: string;
  /** Its project's name, said only of one of another project than the one open. */
  project?: string;
}

const marks = new Map<string, string>();
/**
 * The CLI's mark as markup, as the canvas draws it under the theme on screen: the vendor's colour where it reads, else
 * the ink (`AgentMark`'s "auto"). The tone is given: drawn to a string, a component reads the theme store's first state.
 */
function markOf(agent: keyof typeof AGENTS): string {
  const tone = MARKS[agent]?.brandOn.includes(currentPalette()) ? "brand" : "ink";
  const key = `${tone} ${agent}`;
  let mark = marks.get(key);
  if (mark === undefined) marks.set(key, (mark = renderToStaticMarkup(createElement(AGENTS[agent].Icon, { className: "size-3.5", "aria-hidden": true, tone }))));
  return mark;
}

const ownPill = (status: TerminalStatus, activity: AgentActivity | undefined, payload: TerminalPayload | undefined): Pill =>
  pillOf(status, pillActivity(status, activity), false, payload?.lastReport?.status, payload ? isAsleep(payload) : false);

export function otherAgents(
  nodes: Readonly<Record<string, NodeRecord>>,
  isClosed: (id: string) => boolean,
  workspaces: readonly Workspace[],
  statuses: Readonly<Record<string, TerminalStatus | undefined>>,
  activities: Readonly<Record<string, AgentActivity | undefined>>,
  /** The name of the project of a canvas that is not the one open; undefined for the open one's. */
  projectAway: (workspaceId: string) => string | undefined = () => undefined,
): OtherAgent[] {
  return Object.entries(nodes).flatMap(([id, record]): OtherAgent[] => {
    if (isClosed(id) || !workspaces.some((one) => one.id === record.workspaceId)) return [];
    const status = statuses[id] ?? { state: "stopped" };
    const activity = activities[id];
    const away = projectAway(record.workspaceId);
    const project = away ? { project: away } : {};
    if (record.kind === "fleet") {
      const { name, mission, session } = record.payload;
      // As its pill (`useFleetWord`): the mission's word while the Fleet itself rests.
      const own = status.state !== "running" || activity?.left || activity?.activity === "working" || activity?.activity === "waiting";
      const word = !own && mission ? missionWord(mission, undefined, messages(missionMessages), morningShown(mission, Date.now())) : null;
      const pill = word ?? ownPill(status, activity, session);
      const agent = session?.agent ?? "claude";
      return [{ id, name, cli: AGENTS[agent].label, mark: markOf(agent), state: pill.label, tone: pill.tone, dot: DOT_OF_TONE[pill.tone], ...(mission?.name ? { doing: mission.name } : {}), ...project }];
    }
    if (record.kind !== "terminal" || !record.payload.agent || !listedTerminal(record.payload)) return [];
    const payload = record.payload;
    const pill = ownPill(status, activity, payload);
    const doing = doingOf(payload);
    return [
      {
        id,
        name: payload.name || payload.title,
        cli: AGENTS[payload.agent].label,
        mark: markOf(payload.agent),
        state: pill.label,
        tone: pill.tone,
        dot: DOT_OF_TONE[pill.tone],
        ...(doing ? { doing } : {}),
        ...project,
        ...(payload.spawnedBy ? { parent: payload.spawnedBy } : {}),
      },
    ];
  });
}
