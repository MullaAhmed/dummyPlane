import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { noCli } from "@sb/fixtures/canvasHome";
import { NoAgent } from "./NoAgent";

const meta = {
  title: "Home/NoAgent",
  component: NoAgent,
  render: () => (
    <div className="max-w-5xl">
      <NoAgent />
    </div>
  ),
  parameters: { docs: { story: { height: "600px" } }, ...withFixtures({ projects: exampleProjects(), ipc: noCli }) },
} satisfies Meta<typeof NoAgent>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One card per CLI dummyPlane can install. */
export const Cards: Story = {};
/** "Install" pressed: the command asked before it runs. */
export const InstallAsked: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getAllByRole("button", { name: /install/i })[0]!);
  },
};
/** No project yet: installing asks for a folder. */
export const NoProject: Story = { parameters: withFixtures({ projects: [], ipc: noCli }) };
