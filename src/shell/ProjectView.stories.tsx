import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleWorld, ipcError, withFixtures, type Fixtures } from "@sb/fixtures";
import { screenBytes } from "@sb/fixtures/nodes";
import { SHELL_WORKSPACES, seedUsage } from "@sb/fixtures/shell";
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
  // The whole window: it brings its own ground, bar and rails.
  parameters: { ground: "none", docs: { story: { height: "800px" } } },
} satisfies Meta<typeof ProjectView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A project open on an empty canvas: the floating bar with its tabs, the rails, the Agents dropdown, the command bar, the zoom. */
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

/** A group of three agents' terminals. */
const grouped = () => {
  const ids = ["t-hulk", "t-thor", "t-storm"];
  const agents = EXAMPLE_AGENTS.filter((a) => ids.includes(a.id));
  const scene = canvasOf(ids);
  const frame = { ...createNodeElement("terminal", { x: 100, y: 180 }), id: "g-signin", type: "frame", name: "Sign-in rework", link: null, width: 1960, height: 540, customData: { dummyplane: { kind: "group", role: "backend", pantheon: "marvel" } } };
  const elements = [...(JSON.parse(scene.elementsJson) as object[]).map((e) => ({ ...e, frameId: "g-signin" })), frame];
  return { agents, scene: { ...scene, elementsJson: JSON.stringify(elements), appStateJson: JSON.stringify({ scrollX: 80, scrollY: 140, zoom: { value: 0.5 } }) }, ids };
};

/** Over a picture: the floating bar, the capsule rails, the Agents dropdown, a group's frost and its terminals', all glass. */
export const OverPicture: Story = {
  globals: { ground: "aurora" },
  parameters: view({
    agents: grouped().agents,
    groups: EXAMPLE_GROUPS.slice(0, 1),
    workspaces: SHELL_WORKSPACES,
    ipc: { load_workspace: grouped().scene, git_status: { branch: "main", changed: 2 }, get_scrollback: () => screenBytes() },
    apply: () => {
      setLivePtys(grouped().ids);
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
