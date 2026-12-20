import type { Meta, StoryObj } from "@storybook/react-vite";
import { finishAlertsStore } from "@/app/finishAlertsSetting";
import { withFixtures } from "@sb/fixtures";
import { inForm } from "@sb/fixtures/settings";
import { AlertsSection } from "./AlertsSection";

const meta = { title: "Settings/Alerts", component: AlertsSection, decorators: [inForm] } satisfies Meta<typeof AlertsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The alerts as they start. */
export const Default: Story = {};

/** Finish alerts off. */
export const FinishAlertsOff: Story = { parameters: withFixtures({ apply: () => finishAlertsStore.setState({ enabled: false }) }) };
