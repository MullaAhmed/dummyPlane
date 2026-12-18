import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { StatusScreen } from "./StatusScreen";

const meta = {
  title: "Shell/StatusScreen",
  component: StatusScreen,
  args: { message: "Loading…", failed: false },
  // A whole window: it brings its own ground and title bar.
  parameters: { ground: "none", docs: { story: { height: "600px" } }, ...withFixtures({ ipc: { "plugin:window|is_maximized": false } }) },
} satisfies Meta<typeof StatusScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

/** While the app starts. */
export const Loading: Story = {};

/** A failed start: what failed, what to do, the ways out, then the error's own words. */
export const Failed: Story = {
  args: { failed: true, message: "Could not open the project database", detail: "database disk image is malformed", retry: () => {} },
};

/** No detail from the error. */
export const FailedNoDetail: Story = { args: { failed: true, message: "Could not start dummyPlane", retry: () => {} } };

/** A long message and a long detail wrap. */
export const LongText: Story = { args: { failed: true, message: LONG_TEXT, detail: LONG_TEXT, retry: () => {} } };
