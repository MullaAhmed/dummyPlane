import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, examplePresets, exampleProjects, fails, preset, withFixtures, PROJECT_ID } from "@sb/fixtures";
import { MISSING_ITEMS, MISSING_PRESET, inPane, presetIpc, seedProposals, hangs, releaseHeld } from "@sb/fixtures/settings";
import AgentPresetsSection from "./AgentPresetsSection";
import { presetsIntentStore } from "./presetsIntentStore";
import { agentPresetsStore } from "./store";

const meta = {
  title: "Presets/AgentPresetsSection",
  component: AgentPresetsSection,
  decorators: [inPane(760)],
  parameters: {
    docs: { story: { height: "800px" } },
    ...withFixtures({ projects: exampleProjects(), presets: examplePresets(), ipc: presetIpc() }),
  },
} satisfies Meta<typeof AgentPresetsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Four presets, grouped by CLI; the Default on its page. */
export const Presets: Story = {};

/** A Codex preset chosen (the intent a terminal's Edit leaves). */
export const CodexPreset: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    presets: examplePresets(),
    ipc: { ...presetIpc(), agent_models: [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: ["low", "medium", "high"] }] },
    apply: () => presetsIntentStore.setState({ intent: { kind: "edit", projectId: PROJECT_ID, presetId: "a4" } }),
  }),
};

/** A preset that names things this PC lacks, each said with why. */
export const MissingItems: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    presets: { presets: [MISSING_PRESET], defaultId: "m1", subagentDefaultId: null },
    ipc: { ...presetIpc(), agent_preset_missing: MISSING_ITEMS },
  }),
};

/** Proposals from agents, first in the list: an update shown field by field. */
export const WithProposals: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    presets: examplePresets(),
    ipc: presetIpc(),
    apply: () => {
      seedProposals();
      presetsIntentStore.setState({ intent: { kind: "proposal", projectId: PROJECT_ID, proposalId: "prop-update" } });
    },
  }),
};

/** Long names and descriptions: the list wraps and clamps. */
export const LongText: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    presets: { presets: [preset("l1", LONG_TEXT.slice(0, 90), { description: LONG_TEXT, skills: ["code-review", "design-review", "ux-audit"], instructions: LONG_TEXT }), ...examplePresets().presets], defaultId: "l1", subagentDefaultId: "l1" },
    ipc: presetIpc(),
  }),
};

/** No preset yet: what a preset is and the two ways to make one. */
export const Empty: Story = {
  parameters: withFixtures({ projects: exampleProjects(), presets: { presets: [], defaultId: null, subagentDefaultId: null } }),
};

/** With no project open. */
export const NoProject: Story = {
  parameters: withFixtures({ projects: exampleProjects(), open: null }),
};

/** The presets still being read. */
export const Loading: Story = {
  beforeEach: () => releaseHeld,
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => agentPresetsStore.setState({ status: { [PROJECT_ID]: "loading" } }),
    ipc: { get_setting: hangs },
  }),
};

/** They could not be read: the problem and Retry. */
export const ReadError: Story = {
  parameters: withFixtures({
    projects: exampleProjects(),
    // The file's presets are seeded for every story (the fields merge): taken back here, so the read is tried and fails.
    apply: () => agentPresetsStore.setState({ byProject: {}, status: {} }),
    ipc: { get_setting: fails("io", "The settings database could not be read.") },
  }),
};
