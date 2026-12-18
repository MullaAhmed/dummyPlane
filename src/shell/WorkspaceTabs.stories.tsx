import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent, screen, userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, EXAMPLE_WORKSPACES, LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { MANY_WORKSPACES, SHELL_WORKSPACES } from "@sb/fixtures/shell";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { WorkspaceTabs } from "./WorkspaceTabs";

const tabs = (workspaces: Workspace[], activeId = workspaces[0].id) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    workspaces,
    apply: () => workspacesStore.setState({ activeId }),
  });

const meta = {
  title: "Shell/WorkspaceTabs",
  component: WorkspaceTabs,
  parameters: { pad: 0, docs: { story: { height: "100px" } }, ...tabs(SHELL_WORKSPACES) },
} satisfies Meta<typeof WorkspaceTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every kind of tab: a canvas with its count of agents, one in a folder of its own, Code, Memory, Settings, an output. */
export const EveryKind: Story = {};

/** A tab of another kind in force: it takes the accent. */
export const CodeActive: Story = { parameters: tabs(SHELL_WORKSPACES, "w-code") };

/** An output shown large in a tab. */
export const OutputActive: Story = { parameters: tabs(SHELL_WORKSPACES, "w-output") };

/** The project's one canvas: it cannot be deleted, so it has no ✕. */
export const OneCanvas: Story = { parameters: tabs(EXAMPLE_WORKSPACES) };

/** More tabs than the row holds: it scrolls by the wheel, the cut edge fades, "+" stays in reach. */
export const Overflowing: Story = {
  render: () => (
    <div style={{ width: 640 }}>
      <WorkspaceTabs />
    </div>
  ),
  parameters: tabs(MANY_WORKSPACES, "w-6"),
};

/** A long name and a long folder: both cut. */
export const LongNames: Story = {
  parameters: tabs([{ ...SHELL_WORKSPACES[0], name: LONG_TEXT }, { ...SHELL_WORKSPACES[1], name: LONG_TEXT, folder: `D:/Projects/example-project/${"a-very-long-folder-name-".repeat(3)}` }]),
};

/** Its menu (right click) on a canvas: rename, folder, the scene's files, move, delete. */
export const Menu: Story = {
  parameters: { docs: { story: { height: "520px" } }, ...tabs(SHELL_WORKSPACES, "w2") },
  play: async ({ canvasElement }) => {
    fireEvent.contextMenu(within(canvasElement).getByRole("button", { name: /^Backend/ }).parentElement!);
    await screen.findByRole("menu");
  },
};

/** Renaming (a double click): the name in a field, selected. */
export const Renaming: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.dblClick(within(canvasElement).getByRole("button", { name: /^Workspace 1/ }));
  },
};
