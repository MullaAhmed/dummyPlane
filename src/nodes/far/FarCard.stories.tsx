import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_GROUPS, withFixtures, type AgentSeed } from "@sb/fixtures";
import { canvasStore } from "@/canvas/canvasStore";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { FarCard } from "./FarCard";

/*
 * A node's card from afar, as the canvas draws it: the node's box at its own size, scaled by the zoom, the card inside.
 */

const AGENTS: AgentSeed[] = [
  { id: "f-working", name: "Hulk", state: "working", minutes: 7, ramGb: 1.9, payload: { title: "Sign-in rework", steps: [{ title: "Running the sign-in tests: 48 of 62 pass", state: "en_cours" }] } },
  { id: "f-waiting", name: "Thor", state: "waiting", minutes: 2, ramGb: 0.8, message: "Run the migration on the staging database?", payload: { title: "Sign-in endpoints" } },
  { id: "f-failed", name: "Nehemia", state: "failed", minutes: 5, ramGb: 0.3, summary: "Exit code 1: the sign-in page never loads", payload: { title: "End-to-end test" } },
  { id: "f-blocked", name: "Loki", state: "blocked", minutes: 4, ramGb: 0.4, summary: "Needs a login to the package registry", payload: { title: "Package update" } },
  { id: "f-done", name: "Wanda", agent: "codex", state: "done", minutes: 3, ramGb: 0.5, summary: "Docs check: 4 links fixed, 1 left", payload: { title: "Docs check" } },
  { id: "f-ready", name: "Storm", state: "ready", minutes: 20, ramGb: 0.4, payload: { title: "Lint sweep" } },
  { id: "f-asleep", name: "Elide", state: "stopped", payload: { title: "Release notes", stoppedIdle: true } },
  { id: "f-stopped", name: "Rogue", agent: "gemini", state: "stopped", payload: { title: "Repo questions" } },
  { id: "f-decider", name: "Sif", state: "waiting", minutes: 1, ramGb: 0.4, message: "Re-index the whole repo, or only src/?", payload: { title: "Playbooks", autonomous: true } },
  { id: "f-large", name: "Gamora", agent: "grok", state: "working", minutes: 12, ramGb: 4.6, payload: { title: "Index the repo" } },
  { id: "f-chat", name: "Vision", state: "working", minutes: 2, payload: { title: "Search and filters", engine: { threadId: "th-vision", model: "claude-opus-5-5" } } },
];

const NODE = { width: 716, height: 436 };

/** The node's box at `zoom`, its card in it. */
function Node({ id, zoom }: { id: string; zoom: number }) {
  return (
    <div style={{ width: NODE.width * zoom, height: NODE.height * zoom }}>
      <div className="relative origin-top-left" style={{ ...NODE, transform: `scale(${zoom})` }}>
        <FarCard nodeId={id} />
      </div>
    </div>
  );
}

/** The canvas at `zoom`, the agents above on it; Sif's question is the Decider's. */
const at = (zoom: number, more: (() => void) | undefined = undefined) =>
  withFixtures({
    agents: AGENTS,
    groups: EXAMPLE_GROUPS,
    apply: () => {
      canvasStore.setState((s) => ({ view: { ...s.view, zoom } }));
      deciderWaitsStore.setState({ autonomous: { "f-decider": true } });
      more?.();
    },
  });

const meta = {
  title: "Nodes/Far/FarCard",
  component: Node,
  args: { id: "f-working", zoom: 0.35 },
  parameters: at(0.35),
} satisfies Meta<typeof Node>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At work: its step under way, its memory. */
export const Working: Story = {};
/** Its question in a wait-edged box. */
export const Waiting: Story = { args: { id: "f-waiting" } };
/** Why it failed, in a danger-edged box. */
export const Failed: Story = { args: { id: "f-failed" } };
/** A blocked report asks for the person. */
export const Blocked: Story = { args: { id: "f-blocked" } };
/** Its report's line. */
export const Done: Story = { args: { id: "f-done" } };
/** At rest. */
export const Ready: Story = { args: { id: "f-ready" } };
/** Stopped to free its memory. */
export const Asleep: Story = { args: { id: "f-asleep" } };
/** Stopped by the person: no memory figure. */
export const Stopped: Story = { args: { id: "f-stopped" } };
/** The Decider holds its question: quiet, no wait colour. */
export const WithTheDecider: Story = { args: { id: "f-decider" } };
/** Over 4 GB: a triangle and the words. */
export const LargeMemory: Story = { args: { id: "f-large" } };
/** A chat the engine runs: the same card, no memory figure. */
export const Chat: Story = { args: { id: "f-chat" } };
/** Selected: the accent's edge. */
export const Selected: Story = { args: { id: "f-ready" }, parameters: at(0.35, () => canvasStore.setState((s) => ({ view: { ...s.view, selectedIds: ["f-ready"] } }))) };
/** At 18 %: only its mark and its name. */
export const Tiny: Story = { args: { id: "f-waiting", zoom: 0.18 }, parameters: at(0.18) };
/** A Fleet on its mission: its name, its CLI, its task and the word its pill reads. */
export const Fleet: Story = {
  args: { id: "f-fleet" },
  parameters: at(0.35, () => {
    nodesStore.setState((s) => ({
      nodes: { ...s.nodes, "f-fleet": { workspaceId: "w-1", kind: "fleet", payload: { name: "Avengers", mission: { state: "en_cours", maxAgents: 3, task: "Rework the sign-in flow end to end", members: [] } } } as never },
    }));
    terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, "f-fleet": { state: "running" } } }));
  }),
};
/** Every state side by side, at 35 %. */
export const AllStates: Story = {
  render: ({ zoom }) => (
    <div className="flex w-[1032px] flex-wrap gap-4">
      {AGENTS.map((agent) => (
        <Node key={agent.id} id={agent.id} zoom={zoom} />
      ))}
    </div>
  ),
};
