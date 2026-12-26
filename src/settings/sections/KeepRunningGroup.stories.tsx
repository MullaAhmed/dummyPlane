import type { Meta, StoryObj } from "@storybook/react-vite";
import { inForm } from "@sb/fixtures/settings";
import { KeepRunningView } from "./KeepRunningGroup";

const meta: Meta<typeof KeepRunningView> = {
  title: "Settings/Closing the window",
  component: KeepRunningView,
  decorators: [inForm],
  args: { on: false, signIn: "off", onKeep: () => undefined, onSignIn: () => undefined },
};
export default meta;
type Story = StoryObj<typeof KeepRunningView>;

export const Off: Story = {};
export const On: Story = { args: { on: true } };
export const AtSignIn: Story = { args: { on: true, signIn: "on" } };
export const OffInWindows: Story = { args: { on: true, signIn: "offInWindows" } };
export const AnotherCopy: Story = { args: { on: true, signIn: "otherCopy" } };
