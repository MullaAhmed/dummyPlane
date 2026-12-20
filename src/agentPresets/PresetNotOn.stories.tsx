import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { inCard } from "@sb/fixtures/settings";
import { PresetNotOn } from "./PresetNotOn";

const meta = {
  title: "Presets/PresetNotOn",
  component: PresetNotOn,
  args: { agent: "codex" },
  decorators: [inCard(560)],
} satisfies Meta<typeof PresetNotOn>;

export default meta;
type Story = StoryObj<typeof meta>;

const open: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(await within(canvasElement).findByRole("button"));
};

/** Folded, as the editor shows it. */
export const Folded: Story = {};

/** What Codex does not take. */
export const Codex: Story = { play: open };

/** What Gemini CLI does not take. */
export const Gemini: Story = { args: { agent: "gemini" }, play: open };

/** What Grok does not take. */
export const Grok: Story = { args: { agent: "grok" }, play: open };
