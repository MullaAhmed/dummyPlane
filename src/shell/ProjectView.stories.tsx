import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, exampleWorld, ipcError, withFixtures, type Fixtures } from "@sb/fixtures";
import { seedUsage } from "@sb/fixtures/shell";
import { createNodeElement } from "@/canvas/nodeElement";
import { setLivePtys } from "@/nodes/terminal/registry";
import { workspacesStore } from "@/store/workspaces";
import { ProjectView } from "./ProjectView";

/** A canvas holding `ids` as terminal nodes, side by side, the view at 75 % on them. */
function canvasOf(ids: string[]) {
  const elements = ids.map((id, i) => ({ ...createNodeElement("terminal", { x: 420 + i * 640, y: 420 }), id, link: `dummyplane://terminal/${id}` }));
  return { elementsJson: JSON.stringify(elements), appStateJson: JSON.stringify({ scrollX: 40, scrollY: 40, zoom: { value: 0.75 } }), files: [], nodes: [] };
}

/** What the view asks of the window, of git and of the canvas's saves, beside each story's own answers. */
const QUIET = { "plugin:window|is_maximized": false, save_scene: null, git_worktree: null, pty_resize: null };

const view = (patch: Fixtures = {}) => withFixtures({ ...exampleWorld(), ...patch, ipc: { ...QUIET, ...patch.ipc } });

const meta = {
  title: "Shell/ProjectView",
  component: ProjectView,
  // The whole window: it brings its own ground, bars and rails.
  parameters: { ground: "none", docs: { story: { height: "800px" } } },
} satisfies Meta<typeof ProjectView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A project open on an empty canvas: the bars, the rails, the Agents panel, the command bar, the zoom. */
export const EmptyCanvas: Story = {
  parameters: view({ agents: [], groups: [], ipc: { git_status: { branch: "main", changed: 7 } }, apply: () => seedUsage() }),
};

/** With two agents' terminals on the canvas, one of them waiting (its notice bottom left). */
export const WithAgents: Story = {
  parameters: view({
    agents: EXAMPLE_AGENTS.slice(0, 2).map(({ group: _group, ...agent }) => agent),
    groups: [],
    ipc: { load_workspace: canvasOf(["t-hulk", "t-thor"]), git_status: { branch: "main", changed: 2 } },
    apply: () => {
      // What the app's start learns from Rust after a reload: these processes run, their terminals re-attach to them.
      setLivePtys(["t-hulk", "t-thor"]);
      seedUsage();
    },
  }),
};

/** While the workspaces are read. */
export const Loading: Story = {
  parameters: view({ apply: () => workspacesStore.setState({ status: "loading" }) }),
};

/** The workspaces could not be read. */
export const LoadFailed: Story = {
  parameters: view({ apply: () => workspacesStore.setState({ status: "error", error: ipcError("io", "database is locked").message }) }),
};
