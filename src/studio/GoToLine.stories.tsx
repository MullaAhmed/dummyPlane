import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, screen } from "storybook/test";
import { GoToLine, openGoToLine } from "./GoToLine";

const meta = {
  title: "Studio/GoToLine",
  component: GoToLine,
  parameters: { pad: 0, docs: { story: { height: "240px", inline: false } } },
  play: () => openGoToLine(),
} satisfies Meta<typeof GoToLine>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Ctrl+G's field. */
export const Open: Story = {};
/** Text that is no line: it says so. */
export const Invalid: Story = {
  play: async () => {
    openGoToLine();
    await userEvent.type(await screen.findByRole("textbox"), "forty");
  },
};
