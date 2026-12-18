import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent } from "storybook/test";
import { EXAMPLE_AGENTS, exampleProjects, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { exampleLoops, seedLoops } from "@sb/fixtures/canvasLoops";
import { requestUi } from "@/commands/uiRequests";
import { LoopsDialog } from "./LoopsDialog";

const world = (loops = exampleLoops(), running: string[] = [], stopped: Parameters<typeof seedLoops>[2] = {}) =>
  withFixtures({ agents: EXAMPLE_AGENTS, projects: exampleProjects(), apply: () => seedLoops(loops, running, stopped) });

const open = () => requestUi({ kind: "loops", instant: true });

const meta = {
  title: "Loops/LoopsDialog",
  component: LoopsDialog,
  parameters: { docs: { story: { height: "700px" } }, ...world() },
  play: () => open(),
} satisfies Meta<typeof LoopsDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Loops: one running, one stopped, one off. */
export const List: Story = { parameters: world(exampleLoops(), ["l1"], { l3: "runs" }) };
/** A loop whose only agent is gone: what to do comes first. */
export const NoAgent: Story = { parameters: world([{ ...exampleLoops()[0]!, targets: [] }]) };
/** None yet. */
export const Empty: Story = { parameters: world([]) };
/** A long name. */
export const LongName: Story = { parameters: world([{ ...exampleLoops()[0]!, name: LONG_TEXT }]) };
/** A loop's form, opened from Edit. */
export const Edit: Story = {
  play: async () => {
    open();
    await userEvent.click((await screen.findAllByRole("button", { name: /^edit$/i }))[0]!);
  },
};
/** A new loop's form. */
export const New: Story = {
  play: async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /new loop/i }));
  },
};
