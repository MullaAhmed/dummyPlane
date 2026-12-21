import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { ReleaseNotes } from "./ReleaseNotes";

const NOTES = `## Features
- **Outputs zoom** their own content, from 50% to 200%
- A strip of finished agents can be dragged: \`groups\`

## Fixes
- The wheel over an output stays the canvas's until it is selected
- A toast no longer covers the review's Send button

Thanks for using dummyPlane.`;

const meta = {
  title: "Shell/ReleaseNotes",
  component: ReleaseNotes,
  args: { notes: NOTES },
  render: (args) => (
    <div className="max-w-md">
      <ReleaseNotes {...args} />
    </div>
  ),
} satisfies Meta<typeof ReleaseNotes>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Headings, lists, bold, code and a paragraph. */
export const Default: Story = {};

/** A long release scrolls inside its box. */
export const LongRelease: Story = {
  args: { notes: `${NOTES}\n\n## And more\n${Array.from({ length: 14 }, (_, i) => `- Change ${i + 1}: ${LONG_TEXT}`).join("\n")}` },
};

/** One line. */
export const OneLine: Story = { args: { notes: "Bug fixes." } };
