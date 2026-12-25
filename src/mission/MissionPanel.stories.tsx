import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { exampleProjects, withFixtures, type AgentSeed } from "@sb/fixtures";
import {
  BLOCKED_AGENTS,
  DONE_AGENTS,
  FLEET_ID,
  RUNNING_AGENTS,
  amended,
  blocked,
  finished,
  gated,
  handedOn,
  landing,
  laneless,
  longNames,
  mission,
  nightSet,
  noGoal,
  overnight,
  planned,
  running,
  seedBoard,
  seedFleet,
  task,
} from "@sb/fixtures/canvas";
import { stubCanvasApi } from "@sb/fixtures/shell";
import { leftoversStore } from "./leftovers";
import { refusedStore } from "./land";
import type { Mission } from "./mission";
import { MissionPanel } from "./MissionPanel";

/** The lower half of a Fleet's node, the panel as tall as what it holds (the node caps it at 55% and scrolls). */
function InNode({ width = 440 }: { width?: number }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-dp-line bg-dp-terminal-head [&>section]:max-h-none" style={{ width }}>
      {/* The Fleet's terminal stands above the panel; a strip of it, empty. */}
      <div className="h-14 bg-dp-terminal" />
      <MissionPanel nodeId={FLEET_ID} />
    </div>
  );
}

const fleet = (value: Mission | (() => Mission), agents: AgentSeed[] = [], options: Parameters<typeof seedFleet>[1] = {}, more?: () => void) =>
  withFixtures({
    agents,
    projects: exampleProjects(),
    apply: () => {
      seedFleet(typeof value === "function" ? value() : value, options);
      more?.();
    },
  });

const meta = {
  title: "Fleet/MissionPanel",
  component: MissionPanel,
  args: { nodeId: FLEET_ID },
  render: () => <InNode />,
  parameters: { docs: { story: { height: "900px" } }, ...fleet(running, RUNNING_AGENTS) },
} satisfies Meta<typeof MissionPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At work, by lane: one lane done and merged, one waiting on a question, two tasks queued. */
export const Running: Story = {};
/** No goal yet: the panel asks for one. */
export const NoGoal: Story = { parameters: fleet(noGoal) };
/** Its own turn runs before any plan: working. */
export const Drafting: Story = { parameters: fleet(noGoal, [], { activity: "working" }) };
/** A Fleet that cannot start: the header says why, nothing to set up. */
export const CannotStart: Story = { parameters: fleet(noGoal, [], { status: "error" }) };
/** The plan waits for the go-ahead: lanes, levels, the router and the team. */
export const PlanWaiting: Story = { parameters: fleet(() => planned()) };
/** The plan with the model router on: each task's model beside its level. */
export const PlanRouted: Story = { parameters: fleet(() => planned({ router: true })) };
/** A plan with no lane. */
export const PlanNoLanes: Story = { parameters: fleet(() => planned({ plan: [task("Fix the redirect"), task("Fix the typo", { level: "faible" })] })) };
/** The go-ahead did not start: why, above Launch. */
export const LaunchFailed: Story = { parameters: fleet(() => planned({ error: "A branch named dummyplane/sign-in already exists." })) };
/** The team being formed. */
export const Launching: Story = { parameters: fleet(() => planned({ state: "lancement" })) };
/** An agent reported blocked: its question stands in the foot. */
export const Blocked: Story = { parameters: fleet(blocked, BLOCKED_AGENTS) };
/** One-off tasks, no lane: one row each. */
export const NoLanes: Story = { parameters: fleet(laneless, RUNNING_AGENTS) };
/** Tasks handed on inside the team, one as many times as it may be. */
export const HandedOn: Story = { parameters: fleet(handedOn, RUNNING_AGENTS) };
/** A lane's figures, pressed open: what waits and what is in. */
export const LaneOpened: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole("button", { expanded: false })).find((b) => b.hasAttribute("data-lane-open"))!);
  },
};
/** The Fleet proposes changes to the waiting tasks. */
export const ChangesProposed: Story = { parameters: fleet(amended, RUNNING_AGENTS) };
/** A phase at its gate: its question, an answer, Open. */
export const AtGate: Story = { parameters: fleet(gated, RUNNING_AGENTS) };
/** Finished: the summary, and Clean up. */
export const Finished: Story = { parameters: fleet(() => finished(), DONE_AGENTS) };
/** Stopped by the user. */
export const Stopped: Story = { parameters: fleet(() => finished({ stopped: "user" }), DONE_AGENTS) };
/** `land` asks to bring the work onto main. */
export const LandAsked: Story = { parameters: fleet(landing, DONE_AGENTS) };
/** A Land refused: the files in the way, and Land again. */
export const LandRefused: Story = {
  parameters: fleet(
    () => finished(),
    DONE_AGENTS,
    {},
    () =>
      refusedStore.setState({
        refused: {
          [FLEET_ID]: {
            kind: "dirty",
            files: "src/auth.ts, src/app.tsx",
            error: "error: Your local changes would be overwritten by merge.",
            worktree: "D:/Projects/example-project.worktrees/sign-in",
            request: landing().landing!,
          },
        },
      }),
  ),
};
/** Clean up leftovers: what goes, what stays, and why. */
export const Leftovers: Story = {
  parameters: fleet(
    () => mission(),
    [],
    {},
    () =>
      leftoversStore.setState({
        asks: {
          [FLEET_ID]: {
            at: 1,
            project: "D:/Projects/example-project",
            leftovers: {
              target: "main",
              keptFolder: "D:/Projects/example-project/.dummyplane/worktrees/.kept",
              worktrees: [
                { name: "sign-in-thor", path: "D:/Projects/example-project/.dummyplane/worktrees/sign-in-thor", branch: "dummyplane/sign-in-thor", wip: true, moves: [".env"], moveCount: 1, gone: false },
                { name: "docs-sif", path: "D:/Projects/example-project/.dummyplane/worktrees/docs-sif", branch: "dummyplane/docs-sif", wip: false, moves: [], moveCount: 0, gone: false, kept: "a terminal still works in it" },
              ],
              branches: [{ name: "dummyplane/sign-in", head: "a1b2c3d" }],
              trash: [],
              strays: ["D:/Projects/example-project/.dummyplane/worktrees/old-try"],
            },
          },
        },
      }),
  ),
};
/** A night set up, before the plan is launched: its settings, Edit and Cancel. */
export const NightSet: Story = { parameters: fleet(nightSet) };
/** The morning report of an overnight run. */
export const MorningReport: Story = { parameters: fleet(() => overnight(), DONE_AGENTS) };
/** A Codex Fleet's plan. */
export const CodexPlan: Story = { parameters: fleet(() => planned(), [], { agent: "codex" }) };
/** Long names: what cuts and what wraps. */
export const LongNames: Story = { parameters: fleet(longNames, RUNNING_AGENTS) };
/** In a narrow node. */
export const Narrow: Story = { render: () => <InNode width={320} /> };
/** At work: who runs the team (its Manager) and the board its cards are on, each a press away. */
export const RunBy: Story = { parameters: fleet(() => running({ manager: "t-storm", board: "b-1" }), RUNNING_AGENTS, {}, () => seedBoard("b-1", "Sign-in rework")) };
/** The go-ahead with a board handed to the Fleet: which board the mission runs on. */
export const PlanPicksBoard: Story = {
  parameters: fleet(
    () => planned(),
    [],
    {},
    () => {
      seedBoard("b-1", "Sign-in backlog", true);
      stubCanvasApi([{ id: "b-1", type: "embeddable", isDeleted: false }]);
    },
  ),
};
