import type { Meta, StoryObj } from "@storybook/react-vite";
import { Inline } from "./Inline";

const meta = {
  title: "Outputs/Inline",
  component: Inline,
  args: { text: "A **bold** word, `code`, and [a link](https://example.com)." },
  render: (args) => (
    <p className="w-96 text-(length:--text-ui) text-dp-text">
      <Inline {...args} />
    </p>
  ),
  parameters: { docs: { story: { height: "100px" } } },
} satisfies Meta<typeof Inline>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A table cell's words: bold, code, a link (http or https only). */
export const Words: Story = {};
/** A link that is not http reads as its label. */
export const UnsafeLink: Story = { args: { text: "[not a link](file:///c:/secret)" } };
