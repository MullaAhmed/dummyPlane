import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { exampleMission, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import type { FleetPayload } from "@/nodes/types";
import { FleetMenu } from "./FleetMenu";

const withFleet = (mission?: FleetPayload["mission"]) => withFixtures({ projects: exampleProjects(), apply: () => seedRecords({ "fm-1": nodeRecord("fleet", { name: "Atlas", mission }) }) });

const meta = {
  title: "Nodes/Fleet/FleetMenu",
  component: FleetMenu,
  args: { nodeId: "fm-1", label: "Fleet menu", workspaceId: "w1", onRename: () => {} },
  render: (args) => (
    <div className="flex justify-end" style={{ width: 340 }}>
      <FleetMenu {...args} />
    </div>
  ),
  parameters: { ...withFleet(), docs: { story: { height: "480px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Fleet menu" }));
  },
} satisfies Meta<typeof FleetMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A Fleet with no mission: the chores and its agents. */
export const NoMission: Story = {};
/** A mission under way adds its own rows first. */
export const Running: Story = { parameters: withFleet(exampleMission("en_cours")) };
/** A finished one. */
export const Finished: Story = { parameters: withFleet(exampleMission("terminee")) };
