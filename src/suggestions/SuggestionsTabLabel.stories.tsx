import type { Meta, StoryObj } from "@storybook/react-vite";
import { PROJECT_ID, withFixtures } from "@sb/fixtures";
import { inCard, seedSuggestions } from "@sb/fixtures/settings";
import { SuggestionsTabLabel } from "./SuggestionsTabLabel";

const meta = {
  title: "Suggestions/SuggestionsTabLabel",
  component: SuggestionsTabLabel,
  args: { projectId: PROJECT_ID },
  decorators: [inCard(320)],
  parameters: withFixtures({ apply: () => seedSuggestions() }),
  render: (args) => (
    <span className="text-(length:--text-ui) text-dp-text">
      <SuggestionsTabLabel {...args} />
    </span>
  ),
} satisfies Meta<typeof SuggestionsTabLabel>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Some wait: counted. */
export const Waiting: Story = {};

/** None wait. */
export const None: Story = { parameters: withFixtures({ apply: () => seedSuggestions([]) }) };
