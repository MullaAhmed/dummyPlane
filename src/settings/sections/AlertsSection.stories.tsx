import type { Meta, StoryObj } from "@storybook/react-vite";
import { finishAlertsStore } from "@/app/finishAlertsSetting";
import { nativeNotificationsStore } from "@/app/nativeNotifications";
import { withFixtures } from "@sb/fixtures";
import { inForm } from "@sb/fixtures/settings";
import { AlertsSection } from "./AlertsSection";

const meta = { title: "Settings/Alerts", component: AlertsSection, decorators: [inForm] } satisfies Meta<typeof AlertsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What Windows says of the app's notifications (`toast_state`). */
const windows = (setting: string) => ({ toast_state: { appId: "dev.dummyplane.app", registered: true, setting, error: null } });

/** The alerts as they start: Windows shows the notifications. */
export const Default: Story = { parameters: withFixtures({ ipc: windows("enabled") }) };

/** Windows has the app's notifications off: Settings says so, with the way to turn them on. */
export const WindowsHasThemOff: Story = { parameters: withFixtures({ ipc: windows("disabledForApplication") }) };

/** The Windows notifications switch off: nothing is registered with Windows. */
export const NotificationsOff: Story = { parameters: withFixtures({ apply: () => nativeNotificationsStore.setState({ enabled: false }) }) };

/** Finish alerts off. */
export const FinishAlertsOff: Story = { parameters: withFixtures({ ipc: windows("enabled"), apply: () => finishAlertsStore.setState({ enabled: false }) }) };
