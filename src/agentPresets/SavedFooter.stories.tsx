import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { inPane } from "@sb/fixtures/settings";
import { SavedFooter } from "./SavedFooter";
import { markSaved } from "./savedStore";

const meta = {
  title: "Presets/SavedFooter",
  component: SavedFooter,
  args: { presetId: "a1" },
  decorators: [inPane(44, 640)],
} satisfies Meta<typeof SavedFooter>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Resting: what a change does. */
export const Resting: Story = {};

/** Just saved: for a few seconds. */
// Stamped ahead, so it still says Saved however long the story is looked at.
export const Saved: Story = { parameters: withFixtures({ apply: () => markSaved("a1", Date.now() + 3_600_000) }) };
