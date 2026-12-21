import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { AppCrash, CrashNotice } from "./CrashNotice";

const error = new Error("Cannot read properties of undefined (reading 'length')");

const meta = {
  title: "Shell/CrashNotice",
  component: CrashNotice,
  args: { error, retry: () => {}, compact: false },
  render: (args) => (
    <div className="h-64 w-full max-w-xl">
      <CrashNotice {...args} />
    </div>
  ),
} satisfies Meta<typeof CrashNotice>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A part of the interface that failed to render. */
export const Part: Story = {};

/** Compact, where a floating panel opens (the right lane's width). */
export const Compact: Story = {
  args: { compact: true },
  render: (args) => (
    <div className="h-48 w-84">
      <CrashNotice {...args} />
    </div>
  ),
};

/** A long error is cut at three lines. */
export const LongError: Story = { args: { error: new Error(`${LONG_TEXT}. ${LONG_TEXT}. ${LONG_TEXT}.`) } };

/** The whole window after an error at the root (`AppCrash`). */
export const WholeApp: Story = {
  render: () => <AppCrash error={error} />,
  parameters: { ground: "none", docs: { story: { height: "600px" } }, ...withFixtures({ ipc: { "plugin:window|is_maximized": false } }) },
};
