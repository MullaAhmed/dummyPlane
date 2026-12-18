import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { inForm } from "@sb/fixtures/settings";
import { GeneralSection } from "./GeneralSection";

const meta = {
  title: "Settings/General",
  component: GeneralSection,
  decorators: [inForm],
  parameters: withFixtures({ ipc: { "plugin:app|version": "0.9.0" } }),
} satisfies Meta<typeof GeneralSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The four groups of the section. */
export const Default: Story = {};
