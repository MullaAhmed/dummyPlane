import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, LONG_TEXT, withFixtures, type AgentSeed } from "@sb/fixtures";
import { found } from "@sb/fixtures/agentsArea";
import { AgentRow } from "./AgentRow";
import { remoteStore } from "./remoteControl";

/** Rows as they stand in the Agents dropdown, on its width. */
function Rows({ ids, showAgent, trailing }: { ids: readonly string[]; showAgent?: boolean; trailing?: string }) {
  return (
    <div className="dp-glass-strong w-84 rounded-xl p-2">
      {ids.map((id) => (
        <AgentRow key={id} id={id} showAgent={showAgent} trailing={trailing && <span className="w-12 shrink-0 text-right text-xs text-dp-text-2">{trailing}</span>} />
      ))}
    </div>
  );
}

const one = (patch: Partial<AgentSeed> & Pick<AgentSeed, "state">): AgentSeed => ({ id: "t-row", name: "Hulk", ...patch });

const single = (seed: AgentSeed) => ({
  args: { id: seed.id },
  parameters: withFixtures({ agents: [seed] }),
});

/** A row of the Agents panel, not on screen since 20 December 2026 (Agents/AgentsPanel). */
const meta = {
  title: "Agents/AgentRow",
  tags: ["off-screen"],
  component: AgentRow,
  args: { id: "t-row" },
  render: (args) => <Rows ids={[args.id]} showAgent={args.showAgent} />,
  parameters: withFixtures({ agents: [one({ state: "working" })] }),
} satisfies Meta<typeof AgentRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** At work: a solid dot and "Working". */
export const Working: Story = single(one({ state: "working" }));
/** It asks something. */
export const Waiting: Story = single(one({ state: "waiting", name: "Thor" }));
/** At rest, nothing reported. */
export const Ready: Story = single(one({ state: "ready", name: "Storm" }));
/** Its last report says Done. */
export const Done: Story = single(one({ state: "done", name: "Wanda", agent: "codex" }));
/** Its last report says Blocked. */
export const Blocked: Story = single(one({ state: "blocked", name: "Loki" }));
/** Its last report says Failed. */
export const Failed: Story = single(one({ state: "failed", name: "Nehemia" }));
/** Its process runs, its CLI's prompt is not up yet. */
export const Booting: Story = single(one({ state: "booting", name: "Sif" }));
/** Waiting for its turn in a group's staggered start. */
export const Starting: Story = single(one({ state: "starting", name: "Sif" }));
/** Its process ended, or never started. */
export const Stopped: Story = single(one({ state: "stopped", name: "Rogue", agent: "gemini" }));
/** Its process ended on its own. */
export const Exited: Story = single(one({ state: "exited", name: "Rogue" }));
/** Its process could not start. */
export const Errored: Story = { name: "Error", ...single(one({ state: "error", name: "Nehemia" })) };
/** Stopped by dummyPlane after resting: asleep, not stopped by the user. */
export const Asleep: Story = single(one({ state: "stopped", name: "Storm", payload: { stoppedIdle: true } }));
/** A plain shell: never at work nor waiting. */
export const Shell: Story = single(one({ state: "ready", name: "Shell", agent: "shell" }));

/** Every state, one row each. */
export const AllStates: Story = {
  render: () => <Rows ids={EXAMPLE_AGENTS.map((a) => a.id)} />,
  parameters: withFixtures({ agents: EXAMPLE_AGENTS }),
};

/** A group of several CLIs: each row says which. */
export const MixedGroup: Story = {
  render: () => <Rows ids={EXAMPLE_AGENTS.map((a) => a.id)} showAgent />,
  parameters: withFixtures({ agents: EXAMPLE_AGENTS }),
};

/** How long it has been in its state, as the panel gives it. */
export const WithTime: Story = {
  render: (args) => <Rows ids={[args.id]} trailing="7m 12s" />,
};

/** A mission's Manager wears its badge. */
export const Manager: Story = single(one({ state: "working", name: "Sif", payload: { coordinator: true } }));

/** Remote Control on: the phone by the pill, in the accent. */
export const RemoteOn: Story = {
  parameters: withFixtures({ agents: [one({ state: "ready" })], apply: () => remoteStore.getState().set("t-row", { state: "on" }) }),
};

/** A name far too long: cut, the pill keeps its room. */
export const LongName: Story = single(one({ state: "waiting", name: LONG_TEXT }));

/** The keyboard on the row: the pill gives way to Center, Review, Pause and Close. */
export const Actions: Story = {
  play: async () => (await found(".group button")).focus(),
};

/** At rest, the actions offer Resume instead of Pause. */
export const ActionsAtRest: Story = {
  ...single(one({ state: "ready", name: "Storm" })),
  play: async () => (await found(".group button")).focus(),
};
