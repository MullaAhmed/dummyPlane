import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_FOLDER, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, fails, withFixtures, type Fixtures } from "@sb/fixtures";
import { exampleScene, stubCanvasApi } from "@sb/fixtures/shell";
import { AGENT_IDS } from "@/ipc/pty";
import type { Workspace } from "@/store/workspaces";
import { Palette } from "./Palette";
import { paletteStore } from "./paletteState";
import { recentStore } from "./recent";

const workspace = (id: string, name: string, position: number): Workspace => ({ id, projectId: "p-example", name, position, pantheon: null, kind: "canvas", folder: null });
const WORKSPACES = [workspace("w1", "Workspace 1", 0), workspace("w2", "Backend", 1)];

const FILES = [
  "package.json",
  "README.md",
  "src/auth/signIn.ts",
  "src/auth/signIn.test.ts",
  "src/auth/session.ts",
  "src/pages/SignInPage.tsx",
  "docs/sign-in.md",
];

/** The palette open on `query` over the example canvas: its agents, its groups, the project's files. */
const open = (query: string, patch: Fixtures = {}) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    workspaces: WORKSPACES,
    ...patch,
    ipc: { studio_tree: { entries: FILES.map((path) => ({ path, kind: "file" })), truncated: false }, ...patch.ipc },
    apply: async () => {
      stubCanvasApi(exampleScene(EXAMPLE_AGENTS, EXAMPLE_GROUPS));
      await patch.apply?.();
      paletteStore.setState((s) => ({
        open: true,
        query,
        openings: s.openings + 1,
        context: { project: true, workspaceId: "w1", terminalCount: EXAMPLE_AGENTS.length, terminalId: "t-hulk" },
      }));
    },
  });

const meta = {
  title: "Commands/Palette",
  component: Palette,
  parameters: { docs: { story: { height: "600px" } }, ...open("") },
} satisfies Meta<typeof Palette>;

export default meta;
type Story = StoryObj<typeof meta>;

/** "Go to" (Ctrl+P): terminals, groups, workspaces, other projects. */
export const GoTo: Story = {};

/** Searched: the sections ranked, the best match first, then the files. */
export const Search: Story = { parameters: open("sign") };

/** A file asked with its line (`signIn.ts:42`): the files come first. */
export const FileAtLine: Story = { parameters: open("signIn.ts:42") };

/** Nothing matches. */
export const NoResults: Story = { parameters: open("zzzz") };

/** The other workspaces' scenes still being read. */
export const Loading: Story = {
  parameters: open("", { workspaces: [WORKSPACES[0], workspace("w-slow", "Slow", 1)], ipc: { load_workspace: () => new Promise(() => {}) } }),
};

/** At home: the projects alone. */
export const Home: Story = { parameters: open("", { open: null }) };

/** "> " (Ctrl+Shift+P): the functions, by section, each with its shortcut. */
export const Functions: Story = { parameters: open("> ") };

/** Functions searched. */
export const FunctionsSearch: Story = { parameters: open("> fleet") };

/** The last functions run head the list, under "Recent". */
export const FunctionsRecent: Story = {
  parameters: open("> ", { apply: () => recentStore.setState({ ids: ["app.settings", "agent.fleet"] }) }),
};

/** A function that cannot run is greyed, with why: here, the CLIs not found on this PC. */
export const FunctionsGreyed: Story = {
  parameters: open("> launch", { ipc: { list_agents: () => AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "shell" })) } }),
};

/** A long search that finds nothing, and the project's files that could not be read: the nodes are listed anyway. */
export const LongQueryNoFiles: Story = { parameters: open(LONG_TEXT, { ipc: { studio_tree: fails("io", `${EXAMPLE_FOLDER} could not be read`) } }) };
