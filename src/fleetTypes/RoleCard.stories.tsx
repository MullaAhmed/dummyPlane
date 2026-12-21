import type { Meta, StoryObj } from "@storybook/react-vite";
import { PROJECT_ID, examplePresets } from "@sb/fixtures";
import { exampleFleetTypes, inCard } from "@sb/fixtures/settings";
import { RoleCard } from "./RoleCard";

const TYPE = exampleFleetTypes()[0];

const meta = {
  title: "Fleets/RoleCard",
  component: RoleCard,
  args: { projectId: PROJECT_ID, type: TYPE, role: TYPE.roles[0], index: 0, count: TYPE.roles.length, presets: examplePresets().presets, presetsReady: true, save: async () => null },
  decorators: [inCard(720)],
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof RoleCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The first role: its preset, level and worktree. */
export const First: Story = {};

/** The last one, a cap on how many at once. */
export const Last: Story = { args: { role: TYPE.roles[1], index: 1, count: 2 } };

/** Its preset was deleted. */
export const PresetDeleted: Story = { args: { role: { ...TYPE.roles[0], presetId: "gone" } } };
