import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, withFixtures, type AgentSeed } from "@sb/fixtures";
import { frame, seedFrames, seedView, wire } from "@sb/fixtures/canvasScene";
import { canvasStore } from "@/canvas/canvasStore";
import type { Strip } from "@/canvas/strips";
import { FinishedStrips } from "./FinishedStrips";

const DONE: AgentSeed[] = ["Wanda", "Storm", "Rogue", "Sif"].map((name) => ({ id: `t-${name.toLowerCase()}`, name, state: "done", payload: { title: `${name}'s task`, spawnedBy: "t-hulk" } }));

const strip = (ids: string[], open: boolean): Strip => ({ rootId: "t-hulk", ids, open, x: 60, y: 60, width: 640, height: open ? 260 : 68 });

const world = (value: Strip, agents = DONE, more?: () => void) =>
  withFixtures({
    agents,
    apply: () => {
      seedView();
      seedFrames([frame("g", "Sign-in rework", 40, 20, 700, 360, [], { strips: [value] })]);
      more?.();
    },
  });

const meta = {
  title: "Canvas/FinishedStrips",
  component: FinishedStrips,
  render: () => (
    <div className="relative h-96 w-full">
      <FinishedStrips />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "384px" } }, ...world(strip(DONE.map((a) => a.id), false)) },
} satisfies Meta<typeof FinishedStrips>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Folded: the finished agents' names on one line. */
export const Folded: Story = {};
/** Open: their small cards. */
export const Open: Story = { parameters: world(strip(DONE.map((a) => a.id), true)) };
/** Many names: two lines, then cut. */
export const Many: Story = {
  parameters: world(
    strip(EXAMPLE_AGENTS.concat(DONE).map((a) => a.id), false),
    [...EXAMPLE_AGENTS, ...DONE],
  ),
};
/** A picked node's line runs to two of them: their names lit. */
export const Lit: Story = {
  parameters: world(strip(DONE.map((a) => a.id), false), DONE, () =>
    canvasStore.setState({ activeNode: "t-thor", wires: [wire("w1", "t-thor", "t-storm", [[0, 0], [10, 10]]), wire("w2", "t-wanda", "t-thor", [[0, 0], [10, 10]])] }),
  ),
};
