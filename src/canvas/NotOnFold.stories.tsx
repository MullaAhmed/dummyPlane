import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { InPanel } from "@sb/fixtures/canvasViews";
import { NotOnFold } from "./NotOnFold";

const meta = {
  title: "Canvas/NotOnFold",
  component: NotOnFold,
  args: { agent: "codex" },
  render: (args) => (
    <InPanel width={260}>
      <NotOnFold {...args} />
    </InPanel>
  ),
} satisfies Meta<typeof NotOnFold>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
};

/** Folded, under the edit panel. */
export const Folded: Story = {};
/** What Codex does not do with dummyPlane. */
export const Codex: Story = { play: open };
/** Gemini's list. */
export const Gemini: Story = { args: { agent: "gemini" }, play: open };
/** Claude does it all: nothing is drawn. */
export const Claude: Story = { args: { agent: "claude" } };
