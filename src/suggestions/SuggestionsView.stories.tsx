import type { Meta, StoryObj } from "@storybook/react-vite";
import { PROJECT_ID, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane, seedSuggestions, hangs, releaseHeld } from "@sb/fixtures/settings";
import { SuggestionsView } from "./SuggestionsView";
import { suggestionsStore } from "./store";

const meta = {
  title: "Suggestions/SuggestionsView",
  component: SuggestionsView,
  args: { projectId: PROJECT_ID },
  decorators: [inPane(820)],
  parameters: { docs: { story: { height: "860px" } }, ...withFixtures({ projects: exampleProjects(), apply: () => seedSuggestions() }) },
} satisfies Meta<typeof SuggestionsView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The inbox, newest first. */
export const Inbox: Story = {};

/** Nothing waiting. */
export const Empty: Story = { parameters: withFixtures({ projects: exampleProjects(), apply: () => seedSuggestions([]) }) };

/** Still reading. */
export const Loading: Story = {
  beforeEach: () => releaseHeld,
  parameters: withFixtures({
    projects: exampleProjects(),
    apply: () => suggestionsStore.setState({ status: { [PROJECT_ID]: "loading" } }),
    ipc: { get_setting: hangs },
  }),
};

/** They could not be read. */
export const ReadError: Story = {
  // No suggestions seeded (the file's `apply` is replaced), so the read is tried and fails.
  parameters: withFixtures({ projects: exampleProjects(), apply: () => {}, ipc: { get_setting: fails("io", "The suggestions could not be read.") } }),
};
