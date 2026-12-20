import type { Meta, StoryObj } from "@storybook/react-vite";
import { inForm } from "@sb/fixtures/settings";
import { CanvasSection } from "./CanvasSection";

const meta = { title: "Settings/Canvas", component: CanvasSection, decorators: [inForm] } satisfies Meta<typeof CanvasSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Auto-arrange and the layout Arrange gives. */
export const Default: Story = {};
