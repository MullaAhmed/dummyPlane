import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/MarkDownRenderer",
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Longer Markdown: headings, lists, a table, a fence. */
export const Document: Story = program(`root = Stack([MarkDownRenderer("## Sign-in\\n\\nThe redirect **keeps the query**.\\n\\n- one\\n- two\\n\\n| File | Change |\\n| --- | --- |\\n| redirect.ts | keeps it |\\n\\n\`\`\`ts\\nconst from = url.searchParams.get(\\"from\\");\\n\`\`\`\\n\\nSee [the docs](https://example.com/docs).")])`);
/** The card variant. */
export const Card: Story = program(`root = Stack([MarkDownRenderer("**Note:** the cookie lasts 30 days.", "card")])`);
/** The sunk variant. */
export const Sunk: Story = program(`root = Stack([MarkDownRenderer("**Note:** the cookie lasts 30 days.", "sunk")])`);
