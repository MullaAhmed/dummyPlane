import type { Meta, StoryObj } from "@storybook/react-vite";
import { updatesStore } from "@/app/updates";
import { fails, withFixtures } from "@sb/fixtures";
import { inForm } from "@sb/fixtures/settings";
import { UpdatesSection } from "./UpdatesSection";

const meta = {
  title: "Settings/Updates",
  component: UpdatesSection,
  decorators: [inForm],
  parameters: withFixtures({ ipc: { "plugin:app|version": "0.9.0" } }),
} satisfies Meta<typeof UpdatesSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Up to date. */
export const UpToDate: Story = {};

/** A newer version was found. */
export const UpdateAvailable: Story = {
  parameters: withFixtures({ ipc: { "plugin:app|version": "0.9.0" }, apply: () => updatesStore.setState({ available: { version: "1.0.0", notes: "" } }) }),
};

/** No version to say: the app's name alone. */
export const UnknownVersion: Story = { parameters: withFixtures({ ipc: { "plugin:app|version": fails("io", "No version.") } }) };

/** Automatic checks off. */
export const AutomaticOff: Story = {
  parameters: withFixtures({ ipc: { "plugin:app|version": "0.9.0" }, apply: () => updatesStore.setState({ auto: false }) }),
};
