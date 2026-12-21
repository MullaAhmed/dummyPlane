import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, examplePresets, withFixtures } from "@sb/fixtures";
import { inCard } from "@sb/fixtures/settings";
import { DefaultPresetPickers } from "./DefaultPresetPickers";

const meta = {
  title: "Presets/DefaultPresetPickers",
  component: DefaultPresetPickers,
  args: { projectId: PROJECT_ID },
  decorators: [inCard(720)],
  parameters: withFixtures({ presets: examplePresets() }),
} satisfies Meta<typeof DefaultPresetPickers>;

export default meta;
type Story = StoryObj<typeof meta>;

/** In the pop-up's foot: names at the left, pickers at the right. */
export const Stacked: Story = { args: { selectClassName: "w-40" } };

/** In the bar over the Settings list. */
export const Inline: Story = { args: { inline: true } };

/** Neither set. */
export const NoneSet: Story = { parameters: withFixtures({ presets: { ...examplePresets(), defaultId: null, subagentDefaultId: null } }) };

/** The sub-agents' list open: Claude's presets alone. */
export const SubagentListOpen: Story = {
  args: { inline: true },
  parameters: { docs: { story: { height: "320px" } } },
  play: async ({ canvasElement }) => {
    const [, subagents] = await within(canvasElement).findAllByRole("combobox");
    await userEvent.click(subagents);
  },
};
