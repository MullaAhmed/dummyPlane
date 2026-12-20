import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { exampleSuggestions, inCard } from "@sb/fixtures/settings";
import { DraftPreview } from "./DraftPreview";

const [PRESET, FLEET, SKILL, PLUGIN, MEMORY] = exampleSuggestions();

const meta = {
  title: "Suggestions/DraftPreview",
  component: DraftPreview,
  args: { draft: PRESET.draft, busy: false, onAcceptItem: () => {}, onDismissItem: () => {} },
  decorators: [inCard(720)],
} satisfies Meta<typeof DraftPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A preset's kit and instructions. */
export const Preset: Story = {};

/** A preset with nothing on. */
export const EmptyKit: Story = { args: { draft: { kind: "preset", name: "Plain", agent: "claude", skills: [], plugins: [], mcpServers: [], instructions: "" } } };

/** A fleet type's roles and phases. */
export const FleetType: Story = { args: { draft: FLEET.draft } };

/** A skill, its body folded. */
export const Skill: Story = { args: { draft: SKILL.draft } };

/** The same body shown whole. */
export const SkillWhole: Story = {
  args: { draft: SKILL.draft },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button"));
  },
};

/** A plugin. */
export const Plugin: Story = { args: { draft: PLUGIN.draft } };

/** The four kinds of memory edit. */
export const Memory: Story = { args: { draft: MEMORY.draft } };

/** While one is being answered. */
export const Busy: Story = { args: { draft: MEMORY.draft, busy: true } };
