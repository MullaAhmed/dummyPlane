import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusPill } from "./StatusPill";

const since = Date.now() - 4 * 60_000;
const running = { state: "running" } as const;

const meta = {
  title: "Nodes/Terminal/StatusPill",
  component: StatusPill,
  args: { status: running, activity: { activity: "working", since } },
  parameters: { docs: { story: { height: "90px" } } },
} satisfies Meta<typeof StatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Working, with how long in its tooltip. */
export const Working: Story = {};
/** Waiting for the user. */
export const Waiting: Story = { args: { activity: { activity: "waiting", since } } };
/** At rest. */
export const Ready: Story = { args: { activity: { activity: "idle", since } } };
/** It reported done and rests. */
export const Done: Story = { args: { activity: { activity: "idle", since }, report: "done" } };
/** It reported it is blocked: the wait tone. */
export const Blocked: Story = { args: { activity: { activity: "idle", since }, report: "blocked" } };
/** It reported it failed. */
export const Failed: Story = { args: { activity: { activity: "idle", since }, report: "failed" } };
/** Its CLI's prompt is not up yet. */
export const Booting: Story = { args: { status: { state: "running", booting: true }, activity: undefined } };
/** Waiting for its staggered start. */
export const Starting: Story = { args: { status: { state: "starting" }, activity: undefined } };
/** Its process ended. */
export const Stopped: Story = { args: { status: { state: "stopped" }, activity: undefined } };
/** Its process ended on its own, with a code. */
export const Exited: Story = { args: { status: { state: "exited", code: 1 }, activity: undefined } };
/** Its process could not start. */
export const Errored: Story = { name: "Error", args: { status: { state: "error", message: "The CLI is not on the PATH." }, activity: undefined } };
/** Stopped by dummyPlane to free its memory. */
export const Asleep: Story = { args: { status: { state: "stopped" }, activity: undefined, asleep: true } };
/** A shell's command running: Working, never Waiting. */
export const ShellBusy: Story = { args: { activity: { activity: "working", since }, shell: true } };
/** A word that stands for the process's own: a Fleet's mission. */
export const MissionWord: Story = { args: { word: { label: "Morning report", tone: "done" } } };
/** The word alone: a row of the sessions sidebar leads with the dot. */
export const WordOnly: Story = { args: { dot: false } };
/** Every state in a column. */
export const AllStates: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      {([
        { status: running, activity: { activity: "working", since } },
        { status: running, activity: { activity: "waiting", since } },
        { status: running, activity: { activity: "idle", since } },
        { status: running, activity: { activity: "idle", since }, report: "done" as const },
        { status: running, activity: { activity: "idle", since }, report: "blocked" as const },
        { status: running, activity: { activity: "idle", since }, report: "failed" as const },
        { status: { state: "starting" } as const },
        { status: { state: "stopped" } as const },
        { status: { state: "exited", code: 1 } as const },
        { status: { state: "error", message: "No CLI." } as const },
      ]).map((props, i) => (
        <StatusPill key={i} {...(props as Parameters<typeof StatusPill>[0])} />
      ))}
    </div>
  ),
};
