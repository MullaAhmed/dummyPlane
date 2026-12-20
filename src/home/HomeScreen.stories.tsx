import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, exampleProjects, withFixtures, type Fixtures } from "@sb/fixtures";
import { noCli, homeMachine } from "@sb/fixtures/canvasHome";
import { sceneFixtures } from "@sb/fixtures/redesign";
import { HomeScreen } from "./HomeScreen";

const home = (more: Fixtures = {}, cli = homeMachine) =>
  withFixtures({
    projects: exampleProjects(),
    open: null,
    ...more,
    ipc: { ...cli, ...more.ipc },
  });

const meta = {
  title: "Home/HomeScreen",
  component: HomeScreen,
  parameters: { pad: 0, ground: "none", docs: { story: { height: "760px", inline: false } }, ...home() },
} satisfies Meta<typeof HomeScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three projects, agents live in two. */
export const Projects: Story = {};
/** Eight agents at work in two projects: one waits, one failed, one is with the Decider. */
export const LiveAgents: Story = { parameters: withFixtures(sceneFixtures({ open: null, ipc: homeMachine })) };
/** The first run: no project yet, a CLI installed. */
export const FirstRun: Story = { parameters: home({ projects: [] }) };
/** No project and no coding agent: getting started, then what can be installed. */
export const NoAgentNoProject: Story = { parameters: home({ projects: [] }, noCli) };
/** Projects, but no coding agent installed. */
export const NoAgent: Story = { parameters: home({}, noCli) };
/** A project whose folder is gone. */
export const MissingFolder: Story = {
  parameters: home({ projects: exampleProjects().map((p, i) => (i === 1 ? { ...p, missing: true, liveAgents: 0, liveAgentIds: [] } : p)) }),
};
/** One project. */
export const OneProject: Story = { parameters: home({ projects: exampleProjects().slice(0, 1) }) };
/** Long names and paths: cut, the path from its start. */
export const LongNames: Story = {
  parameters: home({ projects: exampleProjects().map((p) => ({ ...p, name: LONG_TEXT, path: `D:/Projects/${"a-very-long-folder-name/".repeat(4)}${p.name}` })) }),
};
