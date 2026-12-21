import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleNotifications, exampleProjects, withFixtures, type Fixtures } from "@sb/fixtures";
import { SHELL_WORKSPACES } from "@sb/fixtures/shell";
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

/** On a canvas: every button at rest, unread news on the bell. */
export const Waiting: Story = {};

/** Over a picture: the capsule is a frosted pane. */
export const OverPicture: Story = { globals: { ground: "aurora" } };

/** Nothing unread. */
export const Quiet: Story = {
  parameters: rail({ agents: EXAMPLE_AGENTS.filter((a) => a.state !== "waiting"), notifications: [] }),
};

/** The first button: the collaborative canvas is not built yet, a note beside it says so. */
export const ComingSoon: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /Collaborative canvas/ }));
    await screen.findByRole("dialog");
  },
};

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
