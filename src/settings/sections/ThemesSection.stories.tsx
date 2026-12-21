import type { Meta, StoryObj } from "@storybook/react-vite";
import { inForm } from "@sb/fixtures/settings";
import { ThemesSection } from "./ThemesSection";

const meta = {
  title: "Settings/Themes",
  component: ThemesSection,
  decorators: [inForm],
  parameters: { docs: { story: { height: "980px" } } },
} satisfies Meta<typeof ThemesSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The two themes, then what both share: the background (Plain) and the glass sliders. */
export const Default: Story = {};

/** A picture behind: the background's Dim shows too. */
export const OverPicture: Story = { globals: { ground: "aurora" } };
