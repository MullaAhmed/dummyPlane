import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_GROUPS, exampleProjects, WORKSPACE_ID, withFixtures } from "@sb/fixtures";
import { AskUi } from "@sb/fixtures/agentsArea";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import type { ArrangeTarget } from "./arrangeAs";
import { ArrangeLayoutMenu } from "./ArrangeLayoutMenu";

function Asked({ target }: { target: ArrangeTarget }) {
  return (
    <div className="h-[360px]">
      <ArrangeLayoutMenu />
      <AskUi request={{ kind: "arrangeMenu", workspaceId: WORKSPACE_ID, target, at: { x: 40, y: 40 } }} />
    </div>
  );
}

const meta = {
  title: "Agents/ArrangeLayoutMenu",
  component: ArrangeLayoutMenu,
  render: () => <Asked target={{ kind: "scene", only: [] }} />,
  parameters: { docs: { story: { height: "360px" } }, ...withFixtures({ projects: exampleProjects() }) },
} satisfies Meta<typeof ArrangeLayoutMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** "Choose a layout" for the canvas: the seven layouts, the saved one ticked. */
export const Canvas: Story = {};

/** Another saved layout is the one ticked. */
export const SavedColumns: Story = {
  parameters: withFixtures({ projects: exampleProjects(), apply: () => arrangeLayoutStore.setState({ layout: "columns-3" }) }),
};

/** For a group that keeps no layout: none is ticked. */
export const Group: Story = {
  render: () => <Asked target={{ kind: "group", id: EXAMPLE_GROUPS[0].id }} />,
  parameters: withFixtures({ projects: exampleProjects(), groups: EXAMPLE_GROUPS }),
};
