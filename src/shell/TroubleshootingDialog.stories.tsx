import type { Meta, StoryObj } from "@storybook/react-vite";
import { fails, withFixtures } from "@sb/fixtures";
import { exampleDiagnostics } from "@sb/fixtures/shell";
import type { Diagnostics } from "@/app/diagnostics";
import { showTroubleshooting } from "./troubleshoot";
import { TroubleshootingDialog } from "./TroubleshootingDialog";

/** Opened as the menus open it: the diagnostics are asked of Rust, here of the story. */
const opened = (diagnostics: unknown) =>
  withFixtures({
    ipc: { diagnostics: diagnostics as Diagnostics, "plugin:app|version": "0.9.0", refresh_path: null },
    apply: () => void showTroubleshooting({ instant: true }),
  });

const meta = {
  title: "Shell/TroubleshootingDialog",
  component: TroubleshootingDialog,
  parameters: { docs: { story: { height: "640px" } }, ...opened(exampleDiagnostics()) },
} satisfies Meta<typeof TroubleshootingDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Everything found but one CLI. */
export const Found: Story = {};
/** No Git, no Git Bash, the local server down: each says what depends on it. */
export const Missing: Story = { parameters: opened(exampleDiagnostics({ git: null, gitBash: null, server: false })) };
/** Still checking: the version is there first. */
export const Checking: Story = { parameters: opened(() => new Promise(() => {})) };
/** The diagnostics failed. */
export const Failed: Story = { parameters: opened(fails("io", "The diagnostics could not be run.")) };
