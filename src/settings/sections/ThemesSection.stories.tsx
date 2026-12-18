import type { Meta, StoryObj } from "@storybook/react-vite";
import { inForm } from "@sb/fixtures/settings";
import { ThemesSection } from "./ThemesSection";

const meta = { title: "Settings/Themes", component: ThemesSection, decorators: [inForm] } satisfies Meta<typeof ThemesSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Without Glass: the palettes alone. */
export const Default: Story = {};

/** Under Glass, the background's group shows too. */
export const Glass: Story = { globals: { palette: "glass" }, parameters: { docs: { story: { height: "760px" } } } };
