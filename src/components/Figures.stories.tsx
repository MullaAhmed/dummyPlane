import type { Meta, StoryObj } from "@storybook/react-vite";
import { Figures } from "./Figures";

const meta = {
  title: "Primitives/Figures",
  component: Figures,
  args: { text: "3 · 1 working" },
  render: (args) => (
    <p className="text-(length:--text-ui) text-dp-text">
      <Figures {...args} />
    </p>
  ),
} satisfies Meta<typeof Figures>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Counts in a line of words: the digits in mono, the words in the interface's face. */
export const Counts: Story = {};

/** A duration. */
export const Duration: Story = { args: { text: "11 min" } };

/** Decimals, with a point or a comma, stay one figure. */
export const Decimals: Story = { args: { text: "4.7 GB of 16,0 GB" } };

/** No figure: the words alone. */
export const NoFigures: Story = { args: { text: "Waiting for you" } };

/** Figures one above another line up: they are tabular. */
export const Column: Story = {
  render: () => (
    <div className="grid w-40 gap-1 text-right text-(length:--text-ui) text-dp-text">
      {["1 min", "11 min", "111 min", "1,111 of 6,000"].map((text) => (
        <p key={text}>
          <Figures text={text} />
        </p>
      ))}
    </div>
  ),
};
