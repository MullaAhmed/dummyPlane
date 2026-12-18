import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { homeMachine, noCli } from "@sb/fixtures/canvasHome";
import { agentsStore } from "@/agents/agentsStore";
import { GettingStarted } from "./GettingStarted";

const world = (cli = homeMachine) => withFixtures({ projects: exampleProjects(), ipc: cli, apply: () => agentsStore.getState().load() });

const meta = {
  title: "Home/GettingStarted",
  component: GettingStarted,
  args: { hasProject: false },
  render: (args) => (
    <div className="max-w-5xl">
      <GettingStarted {...args} />
    </div>
  ),
  parameters: world(),
} satisfies Meta<typeof GettingStarted>;

export default meta;
type Story = StoryObj<typeof meta>;

/** No project yet; a CLI is installed. */
export const NoProject: Story = {};
/** No project, no CLI, no Git: all three steps and the CLIs to install. */
export const NothingYet: Story = { parameters: world(noCli) };
/** A project, no CLI. */
export const NoCli: Story = { args: { hasProject: true }, parameters: world(noCli) };
/** Both there: nothing is drawn. */
export const Done: Story = { args: { hasProject: true } };
