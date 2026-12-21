import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, examplePresets, exampleProjects, type AgentSeed, type Fixtures } from "@sb/fixtures";
import { NodeBox, terminalFixtures } from "@sb/fixtures/nodes";
import { groundStore } from "@/app/ground";
import { canvasStore } from "@/canvas/canvasStore";
import { agentActivityStore } from "@/store/agentActivity";
import { bootStore } from "./boot";
import { TerminalNode } from "./TerminalNode";

/** Each state has its own node id: its xterm and the status it holds are per id. */
const seed = (id: string, state: AgentSeed["state"], patch: Partial<AgentSeed> = {}): AgentSeed => ({
  id,
  name: "Hulk",
  state,
  minutes: 7,
  payload: { title: "Sign-in rework", model: "claude-opus-5-5", sessionId: "00000000-0000-4000-8000-000000000001", ...patch.payload },
  ...Object.fromEntries(Object.entries(patch).filter(([key]) => key !== "payload")),
});

function story(s: AgentSeed, extra: Parameters<typeof terminalFixtures>[1] = {}, size: { width?: number; height?: number } = {}) {
  return {
    render: () => (
      <NodeBox {...size}>
        <TerminalNode nodeId={s.id} />
      </NodeBox>
    ),
    parameters: { fixtures: terminalFixtures(s, extra) satisfies Fixtures },
  };
}

const select = (id: string) => () => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: [id] } }));

const meta = {
  title: "Nodes/Terminal/TerminalNode",
  component: TerminalNode,
  args: { nodeId: "tn-working" },
  parameters: { docs: { story: { height: "500px" } } },
} satisfies Meta<typeof TerminalNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At work: the header's facts (memory, model), the screen, the foot's status line. */
export const Working: Story = story(seed("tn-working", "working", { ramGb: 1.9 }));
/** It waits for the user: the frame takes the wait colour. */
export const Waiting: Story = story(seed("tn-waiting", "waiting", { ramGb: 0.8 }));
/** At rest. */
export const Ready: Story = story(seed("tn-ready", "ready", { minutes: 20, ramGb: 0.4 }));
/** It reported done. */
export const Done: Story = story(seed("tn-done", "done", { ramGb: 0.5 }));
/** It reported it is blocked. */
export const Blocked: Story = story(seed("tn-blocked", "blocked", { summary: "Needs a login to the package registry." }));
/** It reported it failed. */
export const Failed: Story = story(seed("tn-failed", "failed", { summary: "Two end-to-end tests still fail." }));
/** Its CLI starts: the card says so and shows what was typed meanwhile (after a short grace). */
export const Booting: Story = story(seed("tn-booting", "booting"), {
  apply: () => bootStore.setState({ boots: { "tn-booting": { token: 1, chunks: ["then run the tests"] } } }),
});
/** Waiting for its staggered start in a group. */
export const Starting: Story = story(seed("tn-starting", "starting"));
/** Stopped, with a conversation to take up: the resume card. */
export const Stopped: Story = story(seed("tn-stopped", "stopped"));
/** Stopped by dummyPlane once finished (asleep): it still reads its report. */
export const Asleep: Story = story(
  seed("tn-asleep", "stopped", { payload: { stoppedFinished: true, lastReport: { status: "done", summary: "Docs check: 4 links fixed." } } }),
);
/** Its process ended on its own. */
export const Exited: Story = story(seed("tn-exited", "exited"));
/** Its process could not start. */
export const Errored: Story = { name: "Error", ...story(seed("tn-error", "error", { message: "The CLI could not start: it is not on the PATH." })) };
/** Claude quit and its shell runs on: the card offers the agent back. */
export const ClaudeLeft: Story = story(seed("tn-left", "ready"), {
  apply: () =>
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, "tn-left": { activity: "idle", since: Date.now() - 60_000, left: true } } })),
});
/** Selected on the canvas: the ink frame. */
export const Selected: Story = story(seed("tn-selected", "working"), { apply: select("tn-selected") });
/** A narrow node: the chips give way, the name and Close stay. */
export const Narrow: Story = story(seed("tn-narrow", "working", { name: "Nehemia", ramGb: 4.6, payload: { title: LONG_TEXT, spawnedBy: "t-x", task: LONG_TEXT } }), {}, { width: 360 });
/** A sub-agent with a long task, its line under the name. */
export const LongTask: Story = story(seed("tn-long", "working", { name: "Thor", payload: { title: LONG_TEXT, spawnedBy: "t-x", task: LONG_TEXT, coordinator: true } }));
/** A plain shell: no foot, the status in the header. */
export const Shell: Story = story(seed("tn-shell", "ready", { name: "Sif", agent: "shell", payload: { title: "Shell", model: undefined, sessionId: undefined } }));
/** The Decider: a dotted frame, its scale, its own foot. */
export const Decider: Story = story(seed("tn-decider", "ready", { name: "Decider", payload: { title: "Decider", decider: true, model: "claude-fable-5-2" } }));
/** Started from a preset the repo has. */
export const WithPreset: Story = story(seed("tn-preset", "working", { payload: { presetId: "a3" } }), {
  projects: exampleProjects(),
  presets: examplePresets(),
});

/** Minimized: the card in place of the header and screen. */
export const Minimized: Story = story(seed("tn-min", "working", { payload: { minimized: true, steps: [{ title: "Read the auth code", state: "en_cours" }] } }), {}, { width: 360, height: 72 });

/** Over a picture the body is frosted: the terminal's colour at the Terminal opacity set, over a blur of the picture. */
const overPicture = (id: string, terminalOpacity: number): Story => ({
  ...story(seed(id, "working"), { apply: () => groundStore.setState((s) => ({ settings: { ...s.settings, terminalOpacity } })) }),
  globals: { ground: "aurora" },
});
/** Over a picture, at the default Terminal opacity, 85%. */
export const OverPicture: Story = overPicture("tn-picture", 0.85);
/** Terminal opacity at its least, 50% (Expressive; Calm holds 85%): the most of the picture through the body. */
export const OverPictureSeeThrough: Story = { ...overPicture("tn-seethrough", 0.5), globals: { ground: "aurora", palette: "expressive" } };
/** Terminal opacity at 100%: an opaque body, the head still glass. */
export const OverPictureOpaque: Story = overPicture("tn-opaque", 1);

/** A node whose record is missing: nothing for a moment, then it says so. */
export const Missing: Story = {
  args: { nodeId: "tn-none" },
  render: (args) => (
    <NodeBox height={200}>
      <TerminalNode {...args} />
    </NodeBox>
  ),
};
