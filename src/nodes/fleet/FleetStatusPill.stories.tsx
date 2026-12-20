import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { exampleMission, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import type { FleetPayload } from "@/nodes/types";
import { FleetStatusPill } from "./FleetStatusPill";

const running = { state: "running" } as const;
const rest = { activity: "idle", since: Date.now() - 60_000 } as const;
const fleet = (mission?: FleetPayload["mission"]) => withFixtures({ apply: () => seedRecords({ "fs-1": nodeRecord("fleet", { name: "Atlas", mission }) }) });

const meta = {
  title: "Nodes/Fleet/FleetStatusPill",
  component: FleetStatusPill,
  args: { nodeId: "fs-1", status: running, activity: rest },
  parameters: { ...fleet(), docs: { story: { height: "90px" } } },
} satisfies Meta<typeof FleetStatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Before a mission: the session's own state. */
export const Ready: Story = {};
/** A mission under way. */
export const InProgress: Story = { parameters: fleet(exampleMission("en_cours")) };
/** The word alone, as a Fleet's row in the sessions sidebar ends with it. */
export const WordOnly: Story = { args: { dot: false }, parameters: fleet(exampleMission("en_cours")) };
/** Finished. */
export const Finished: Story = { parameters: fleet(exampleMission("terminee")) };
/** Stopped by the user. */
export const Stopped: Story = { parameters: fleet(exampleMission("terminee", { stopped: "user" })) };
/** The go-ahead could not start it. */
export const NotLaunched: Story = { parameters: fleet(exampleMission("plan", { error: "The worktree could not be made." })) };
/** A night that has ended. */
export const MorningReport: Story = { parameters: fleet(exampleMission("terminee", { overnight: true, budgetMin: 480 })) };
/** The Fleet itself at work: its own state wins over the mission's. */
export const FleetWorking: Story = { args: { activity: { activity: "working", since: Date.now() - 60_000 } }, parameters: fleet(exampleMission("en_cours")) };
/** Its process stopped. */
export const ProcessStopped: Story = { args: { status: { state: "stopped" }, activity: undefined }, parameters: fleet(exampleMission("en_cours")) };
