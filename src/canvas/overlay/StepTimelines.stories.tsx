import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures, type AgentSeed } from "@sb/fixtures";
import { seedView } from "@sb/fixtures/canvasScene";
import { canvasStore } from "@/canvas/canvasStore";
import type { Step } from "@/nodes/steps";
import { StepTimelines } from "./StepTimelines";

const STEPS: Step[] = [
  { title: "Plan", state: "fait" },
  { title: "Read the code", state: "fait" },
  { title: "Set the cookie", state: "en_cours" },
  { title: "Run the tests", state: "a_venir" },
  { title: "Commit", state: "a_venir" },
];

const world = (steps: Step[], agent: Partial<AgentSeed> = {}, width = 640) =>
  withFixtures({
    agents: [{ id: "t-hulk", name: "Hulk", state: "working", ...agent, payload: { steps, ...agent.payload } }],
    apply: () => {
      seedView();
      // A terminal's rect: the frieze hangs under it.
      canvasStore.setState({ nodeRects: { "t-hulk": { x: 40, y: 0, width, height: 60 } } });
    },
  });

const meta = {
  title: "Canvas/StepTimelines",
  component: StepTimelines,
  render: () => (
    <div className="relative h-40 w-full">
      <div className="absolute rounded-lg border border-dp-line bg-dp-terminal" style={{ left: 40, top: 0, width: 640, height: 60 }} />
      <StepTimelines />
    </div>
  ),
  parameters: { pad: 0, ...world(STEPS) },
} satisfies Meta<typeof StepTimelines>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Done, in progress and to come, under the terminal. */
export const Working: Story = {};
/** A step that failed. */
export const Failed: Story = { parameters: world([{ title: "Plan", state: "fait" }, { title: "Run the tests", state: "echec" }, { title: "Commit", state: "a_venir" }]) };
/** Reported done: the frieze reads finished. */
export const Reported: Story = { parameters: world(STEPS, { state: "done" }) };
/** More steps than fit: long titles cut. */
export const Many: Story = { parameters: world(Array.from({ length: 12 }, (_, i) => ({ title: `${LONG_TEXT.slice(0, 30)} ${i}`, state: i < 3 ? "fait" : i === 3 ? "en_cours" : "a_venir" }) as Step)) };
