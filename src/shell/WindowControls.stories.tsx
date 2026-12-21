import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { TITLE_BAR_HEIGHT } from "./layout";
import { WindowControls } from "./WindowControls";

const meta = {
  title: "Shell/WindowControls",
  component: WindowControls,
  render: () => (
    <div className="dp-glass-strong flex w-max overflow-hidden rounded-r-full" style={{ height: TITLE_BAR_HEIGHT }}>
      <WindowControls />
    </div>
  ),
} satisfies Meta<typeof WindowControls>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Minimize, Maximize, Close: the right end of the floating title bar. */
export const Default: Story = { parameters: withFixtures({ ipc: { "plugin:window|is_maximized": false } }) };

/** A maximized window: the middle button restores. */
export const Maximized: Story = { parameters: withFixtures({ ipc: { "plugin:window|is_maximized": true } }) };
