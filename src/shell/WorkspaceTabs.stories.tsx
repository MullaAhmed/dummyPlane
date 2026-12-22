import type { Meta, StoryObj } from "@storybook/react-vite";
import { fireEvent, screen, userEvent, within } from "storybook/test";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, EXAMPLE_WORKSPACES, LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { MANY_WORKSPACES, SHELL_WORKSPACES } from "@sb/fixtures/shell";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { TITLE_BAR_HEIGHT } from "./layout";
import { WorkspaceTabs } from "./WorkspaceTabs";

const tabs = (workspaces: Workspace[], activeId = workspaces[0].id) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    workspaces,
    apply: () => workspacesStore.setState({ activeId }),
  });

/** The tabs stand in the title bar (TitleBar): a bar of its height around them. */
function InBar({ width }: { width?: number }) {
  return (
    <div className="dp-glass-strong flex w-max max-w-full rounded-full px-2" style={{ height: TITLE_BAR_HEIGHT, width }}>
      <WorkspaceTabs />
    </div>
  );
}

const meta = {
  title: "Shell/WorkspaceTabs",
  component: WorkspaceTabs,
  render: () => <InBar />,
  parameters: { docs: { story: { height: "110px" } }, ...tabs(SHELL_WORKSPACES) },
} satisfies Meta<typeof WorkspaceTabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every kind of tab: a canvas with its count of agents, one in a folder of its own, Code, Memory, Settings, an output. */
export const EveryKind: Story = {};

/** A tab of another kind in force: its pill is filled. */
export const CodeActive: Story = { parameters: tabs(SHELL_WORKSPACES, "w-code") };

/** An output shown large in a tab. */
export const OutputActive: Story = { parameters: tabs(SHELL_WORKSPACES, "w-output") };

/** The project's one canvas: it cannot be deleted, so it has no ✕. */
export const OneCanvas: Story = { parameters: tabs(EXAMPLE_WORKSPACES) };

/** More tabs than the row holds: it scrolls by the wheel, the cut edge fades, a menu says how many are out of sight, "+" stays in reach. */
export const Overflowing: Story = {
  render: () => <InBar width={640} />,
  parameters: tabs(MANY_WORKSPACES, "w-6"),
};

/** The menu of every workspace: a tick on the one on screen, a click picks one. */
export const AllTabsMenu: Story = {
  render: () => <InBar width={480} />,
  parameters: { docs: { story: { height: "480px" } }, ...tabs(MANY_WORKSPACES, "w-6") },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: /out of sight/ }));
    await screen.findByRole("menu");
  },
};

/** "+": every kind a tab can hold; Code, Memory and Settings say when their one tab is open already. */
export const NewTabMenu: Story = {
  parameters: { docs: { story: { height: "360px" } }, ...tabs(SHELL_WORKSPACES) },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: "Open a tab" }));
    await screen.findByRole("menu");
  },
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
