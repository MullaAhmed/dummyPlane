import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleNotifications, exampleProjects, withFixtures, type Fixtures } from "@sb/fixtures";
import { SHELL_WORKSPACES } from "@sb/fixtures/shell";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { workspacesStore } from "@/store/workspaces";
import { ActivityRail } from "./ActivityRail";

const rail = (patch: Fixtures = {}) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    workspaces: SHELL_WORKSPACES,
    notifications: exampleNotifications(),
    ...patch,
  });

const meta = {
  title: "Shell/ActivityRail",
  component: ActivityRail,
  // The rail stands at the right edge of the project view, centred on its height.
  render: () => (
    <div className="relative h-[560px] w-full">
      <ActivityRail />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "560px" } }, ...rail() },
} satisfies Meta<typeof ActivityRail>;

export default meta;
type Story = StoryObj<typeof meta>;

/** On a canvas: the Agents panel shown (its button pressed), one agent waits (the pip), unread news on the bell. */
export const Waiting: Story = {};

/** Over a picture: the capsule is a frosted pane. */
export const OverPicture: Story = { globals: { ground: "aurora" } };

/** Nobody waits, nothing unread. */
export const Quiet: Story = {
  parameters: rail({ agents: EXAMPLE_AGENTS.filter((a) => a.state !== "waiting"), notifications: [] }),
};

/** The Agents panel hidden: its button is at rest. */
export const AgentsPanelClosed: Story = { parameters: rail({ apply: () => agentsPanelStore.setState({ open: false }) }) };

/** The Code workspace on screen: its button lit. */
export const CodeOnScreen: Story = { parameters: rail({ apply: () => workspacesStore.setState({ activeId: "w-code" }) }) };

/** The Memory workspace on screen. */
export const MemoryOnScreen: Story = { parameters: rail({ apply: () => workspacesStore.setState({ activeId: "w-notes" }) }) };

/** No project: Code and Memory are off. */
export const NoProject: Story = { parameters: rail({ projects: [], agents: [], groups: [], workspaces: undefined }) };

/** A button's hint opens to the left, away from the window's edge. */
export const Hint: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button", { name: "Memory" }));
    await screen.findByRole("tooltip");
  },
};
