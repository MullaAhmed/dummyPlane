import type { Meta, StoryObj } from "@storybook/react-vite";
import { inCard } from "@sb/fixtures/settings";
import { FactText, Spans } from "./FactText";

const meta = {
  title: "Memory/FactText",
  component: FactText,
  args: { text: "The end-to-end tests need the seeded database: run `npm run seed` first, or the sign-in test fails on an empty table." },
  decorators: [inCard(560)],
  render: (args) => (
    <p className="text-(length:--text-ui) leading-5 text-pretty">
      <FactText {...args} />
    </p>
  ),
} satisfies Meta<typeof FactText>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Its first words as a head, code in the code font. */
export const WithHead: Story = {};

/** New since it was last seen. */
export const Fresh: Story = { args: { fresh: true } };

/** No colon to split on. */
export const OneSentence: Story = { args: { text: "Buttons are sentence case." } };

/** Paths and commands read as code. */
export const Code: Story = {
  render: () => (
    <p className="text-(length:--text-ui) leading-5 text-dp-text">
      <Spans text="Colours live in src/theme/tokens.css, built by `npm run build`; see package.json." />
    </p>
  ),
};
