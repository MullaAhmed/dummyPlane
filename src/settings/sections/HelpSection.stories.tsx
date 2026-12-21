import type { Meta, StoryObj } from "@storybook/react-vite";
import { inForm } from "@sb/fixtures/settings";
import { HelpSection } from "./HelpSection";

const meta = { title: "Settings/Help", component: HelpSection, decorators: [inForm] } satisfies Meta<typeof HelpSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Troubleshooting and the logs. */
export const Default: Story = {};
