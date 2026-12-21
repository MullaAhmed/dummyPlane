import type { Meta, StoryObj } from "@storybook/react-vite";
import { inForm } from "@sb/fixtures/settings";
import { AppearanceSection } from "./AppearanceSection";

const meta = { title: "Settings/Appearance", component: AppearanceSection, decorators: [inForm] } satisfies Meta<typeof AppearanceSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The two themes, colours only, the toolbar's one chosen. */
export const Default: Story = {};

/** Calm chosen. */
export const CalmChosen: Story = { globals: { palette: "calm" } };
