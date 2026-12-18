import type { Meta, StoryObj } from "@storybook/react-vite";
import { menuLayoutStore } from "@/menus/menuLayout";
import { withFixtures } from "@sb/fixtures";
import { inCard } from "@sb/fixtures/settings";
import { EDITOR_COLUMN, Group, ResetBar } from "./shared";

const meta = {
  title: "Settings/MenusShared",
  component: ResetBar,
  args: { menu: "menu.terminal" },
  decorators: [inCard(640)],
} satisfies Meta<typeof ResetBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A group of rows under its heading. */
export const GroupOfRows: Story = {
  render: () => (
    <div className={EDITOR_COLUMN}>
      <Group label="In the menu">
        <li className="px-2 py-1 text-(length:--text-ui) text-dp-text">Copy link</li>
        <li className="px-2 py-1 text-(length:--text-ui) text-dp-text">Minimize</li>
      </Group>
    </div>
  ),
};

/** Nothing changed: nothing to reset. */
export const ResetBarUnchanged: Story = {};

/** This menu changed: both buttons live. */
export const ResetBarChanged: Story = {
  parameters: withFixtures({ apply: () => menuLayoutStore.setState({ loaded: true, layouts: { "menu.terminal": { pinned: [], order: [], hidden: ["terminal.copyLink"] } } }) }),
};
