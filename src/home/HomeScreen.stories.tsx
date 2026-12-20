import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, examplePresets, exampleProjects, withFixtures, type Fixtures } from "@sb/fixtures";
import { noCli, homeMachine, homeScene } from "@sb/fixtures/canvasHome";
import { HomeScreen } from "./HomeScreen";

/** The example projects with no agent live: the stories of the first steps show those, not agents. */
const quiet = () => exampleProjects().map((p) => ({ ...p, liveAgents: 0, liveAgentIds: [] }));

const home = (more: Fixtures = {}, cli = homeMachine) =>
  withFixtures({
    projects: quiet(),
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

/** Agents at work in two projects, nothing asking: the figures and the live list. */
export const Projects: Story = { parameters: withFixtures(homeScene({ agents: ["t-hulk", "t-loki"], week: null, finishes: false })) };
/** Every card: one waits, one failed, one is with the Decider, two finished today, three steps of five done. */
export const LiveAgents: Story = { parameters: { ...withFixtures(homeScene()), docs: { story: { height: "900px", inline: false } } } };
/** Nothing runs and every step is done: the projects alone. */
export const Quiet: Story = { parameters: home({ presets: examplePresets(), settings: { "memory.instructions": "Be brief" } }) };
/** Nothing runs, steps left to set up, and no Git: the one card. */
export const SetUpLeft: Story = { parameters: home({}, { ...homeMachine, ...{ diagnostics: noCli.diagnostics } }) };
/** Agents of canvases not read this run are counted, and a row opens their project. */
export const AgentsNotRead: Story = { parameters: home({ projects: exampleProjects() }) };
/** The first run: no project yet, a CLI installed. */
export const FirstRun: Story = { parameters: home({ projects: [] }) };
/** No project and no coding agent: getting started, then what can be installed. */
export const NoAgentNoProject: Story = { parameters: home({ projects: [] }, noCli) };
/** Projects, but no coding agent installed. */
export const NoAgent: Story = { parameters: home({}, noCli) };
/** A project whose folder is gone. */
export const MissingFolder: Story = { parameters: home({ projects: quiet().map((p, i) => (i === 1 ? { ...p, missing: true } : p)) }) };
/** One project. */
export const OneProject: Story = { parameters: home({ projects: quiet().slice(0, 1) }) };
/** Long names and paths: cut, the path from its start. */
export const LongNames: Story = {
  parameters: home({ projects: quiet().map((p) => ({ ...p, name: LONG_TEXT, path: `D:/Projects/${"a-very-long-folder-name/".repeat(4)}${p.name}` })) }),
};
