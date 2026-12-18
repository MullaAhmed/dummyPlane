import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { LONG_TEXT, PROJECT_ID, exampleProjects, withFixtures } from "@sb/fixtures";
import { exampleSuggestions, inCard, seedSuggestions } from "@sb/fixtures/settings";
import { SuggestionCard } from "./SuggestionCard";

const [PRESET, FLEET, SKILL, PLUGIN, MEMORY] = exampleSuggestions();

const meta = {
  title: "Suggestions/SuggestionCard",
  component: SuggestionCard,
  args: { projectId: PROJECT_ID, suggestion: PRESET },
  decorators: [inCard(720)],
  parameters: { docs: { story: { height: "560px" } }, ...withFixtures({ projects: exampleProjects(), apply: () => seedSuggestions() }) },
} satisfies Meta<typeof SuggestionCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A preset, with the evidence folded. */
export const Preset: Story = {};

/** The evidence open. */
export const EvidenceOpen: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByText("Evidence"));
  },
};

/** A fleet type, from an agent. */
export const FleetType: Story = { args: { suggestion: FLEET } };

/** A skill, its body folded past six lines. */
export const Skill: Story = { args: { suggestion: SKILL } };

/** A plugin. */
export const Plugin: Story = { args: { suggestion: PLUGIN } };

/** Memory edits, each accepted or dismissed on its own. */
export const Memory: Story = { args: { suggestion: MEMORY }, parameters: { docs: { story: { height: "640px" } } } };

/** After a skill made from facts: keep them or forget them. */
export const FollowUp: Story = {
  args: {
    suggestion: {
      ...SKILL,
      status: "accepted",
      followUp: "facts",
      draft: { kind: "skill", name: "cut-a-release", description: "", body: "", facts: [{ name: "release-is-manual", version: "v1" }, { name: "dev-server-port", version: "v1" }] },
    },
  },
};

/** A long title and reason. */
export const LongText: Story = { args: { suggestion: { ...PRESET, title: LONG_TEXT, why: `${LONG_TEXT}. ${LONG_TEXT}.` } } };
