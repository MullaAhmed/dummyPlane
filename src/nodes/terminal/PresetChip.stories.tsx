import type { Meta, StoryObj } from "@storybook/react-vite";
import { examplePresets, exampleProjects, withFixtures, type AgentSeed } from "@sb/fixtures";
import { payloadOf } from "@sb/fixtures/nodes";
import { PresetChip } from "./PresetChip";

const seed = (patch: AgentSeed["payload"]): AgentSeed => ({ id: "pc", name: "Hulk", state: "ready", payload: patch });
const fixtures = (patch: AgentSeed["payload"]) => withFixtures({ agents: [seed(patch)], projects: exampleProjects(), presets: examplePresets() });

const meta = {
  title: "Nodes/Terminal/PresetChip",
  component: PresetChip,
  args: { nodeId: "pc", payload: payloadOf(seed({ presetId: "a3" })) },
  parameters: { ...fixtures({ presetId: "a3" }), docs: { story: { height: "90px" } } },
} satisfies Meta<typeof PresetChip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The preset the terminal started from. */
export const Applied: Story = {};
/** A launch went without a plugin: the warning, its name in the hint. */
export const Missing: Story = {
  args: { payload: payloadOf(seed({ presetId: "a3", presetMissing: [{ kind: "plugin", name: "design-kit@example-plugins" }] as never })) },
  parameters: fixtures({ presetId: "a3" }),
};
/** A preset the repo no longer has: nothing. */
export const Deleted: Story = {
  render: (args) => (
    <div className="flex items-center gap-2 text-xs text-dp-text-3">
      <PresetChip {...args} />
      The chip renders nothing.
    </div>
  ),
  args: { payload: payloadOf(seed({ presetId: "gone" })) }, parameters: fixtures({ presetId: "gone" }) };
