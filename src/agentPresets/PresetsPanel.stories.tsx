import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { AGENT_IDS } from "@/ipc/pty";
import { PROJECT_ID, examplePresets, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { presetIpc, seedProposals, hangs, releaseHeld } from "@sb/fixtures/settings";
import { PresetsButton } from "./PresetsPanel";
import { agentPresetsStore } from "./store";

/** The right rail's button at the right edge: its pop-up opens to the left of it. */
const meta = {
  title: "Presets/PresetsPanel",
  component: PresetsButton,
  decorators: [
    (Story) => (
      <div className="flex w-full justify-end" style={{ height: 640 }}>
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: { story: { height: "660px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), ipc: presetIpc() }),
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button"));
  },
} satisfies Meta<typeof PresetsButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The repo's presets, each with what it is for, and the two defaults at the foot. */
export const Open: Story = {};

/** The button alone. */
export const Closed: Story = { play: async () => {} };

/** No project open: the button rests. */
export const NoProject: Story = { parameters: withFixtures({ projects: exampleProjects(), open: null }), play: async () => {} };

/** Proposals wait: one line, Review. */
export const WithProposals: Story = {
  parameters: withFixtures({ projects: exampleProjects(), presets: examplePresets(), ipc: presetIpc(), apply: () => seedProposals() }),
};

/** No preset yet. */
export const Empty: Story = { parameters: withFixtures({ projects: exampleProjects(), presets: { presets: [], defaultId: null, subagentDefaultId: null } }) };

/** A CLI that is not installed: its row greyed, with Install. */
export const CliMissing: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    presets: examplePresets(),
    ipc: { ...presetIpc(), list_agents: AGENT_IDS.map((id) => ({ id, available: id !== "codex" })) },
  }),
};

/** Still reading. */
export const Loading: Story = {
  beforeEach: () => releaseHeld,
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => agentPresetsStore.setState({ status: { [PROJECT_ID]: "loading" } }),
    ipc: { get_setting: hangs },
  }),
};

/** The presets could not be read. */
export const ReadError: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    // The file's presets are seeded for every story (the fields merge): taken back here, so the read is tried and fails.
    apply: () => agentPresetsStore.setState({ byProject: {}, status: {} }),
    ipc: { get_setting: fails("io", "The settings database could not be read.") },
  }),
};
