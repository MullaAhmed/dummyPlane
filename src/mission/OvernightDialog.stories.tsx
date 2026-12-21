import type { Meta, StoryObj } from "@storybook/react-vite";
import { fails, exampleProjects, withFixtures } from "@sb/fixtures";
import { FLEET_ID, mission, nightSet, seedFleet } from "@sb/fixtures/canvas";
import { requestUi } from "@/commands/uiRequests";
import type { Mission } from "./mission";
import { OvernightDialog, OvernightRun } from "./OvernightDialog";

const fleet = (value: () => Mission, checks: unknown = { git: true, gh: true }, options: Parameters<typeof seedFleet>[1] = {}) =>
  withFixtures({
    projects: exampleProjects(),
    apply: () => seedFleet(value(), options),
    ipc: { mission_checks: typeof checks === "function" ? (checks as () => unknown) : (checks as object) },
  });

const meta = {
  title: "Fleet/OvernightDialog",
  component: OvernightDialog,
  args: { nodeId: FLEET_ID, open: true, onOpenChange: () => {}, instant: true },
  parameters: { docs: { story: { height: "900px" } }, ...fleet(() => mission()) },
} satisfies Meta<typeof OvernightDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A first night: the defaults, the checks passed. */
export const New: Story = {};
/** A night already set: it shows it and changes it. */
export const Change: Story = { parameters: fleet(nightSet) };
/** `gh` is not signed in: the night cannot be prepared. */
export const Blocked: Story = { parameters: fleet(() => mission(), { git: true, gh: false }) };
/** The checks have not answered. */
export const Checking: Story = { parameters: fleet(() => mission(), () => new Promise(() => {})) };
/** The checks failed: a retry. */
export const CheckFailed: Story = { parameters: fleet(() => mission(), fails("io", "The project folder could not be read.") as () => unknown) };
/** A Codex Fleet: Codex's words for what agents may do. */
export const Codex: Story = { parameters: fleet(() => mission(), { git: true, gh: true }, { agent: "codex" }) };
/** Opened by the Fleet's ⋯ menu ("Overnight run…"): nothing until it is asked for. */
export const FromTheMenu: Story = {
  render: () => <OvernightRun nodeId={FLEET_ID} />,
  play: () => {
    requestUi({ kind: "overnightRun", id: FLEET_ID });
  },
};
