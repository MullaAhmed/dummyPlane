import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, fails, withFixtures, type IpcAnswer } from "@sb/fixtures";
import { exampleTokenReport } from "@sb/fixtures/shell";
import { accountsStore } from "@/accounts/store";
import type { Profile } from "@/ipc/accounts";
import { nodesStore } from "@/store/nodes";
import { TokensView } from "./TokensView";

/** Hulk's and Thor's terminals keep their conversations' ids, so the logs' sessions take their names. */
const named = () =>
  nodesStore.setState((s) => {
    const nodes = { ...s.nodes };
    for (const [id, sessionId] of [["t-hulk", "s-hulk"], ["t-thor", "s-thor"]] as const) {
      const record = nodes[id];
      if (record?.kind === "terminal") nodes[id] = { ...record, payload: { ...record.payload, sessionId } };
    }
    return { nodes };
  });

const report = (answer: IpcAnswer, profiles: Profile[] = []) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    // Both ways: the view reads the profiles once per app, so a story before may have read them already.
    ipc: { token_usage: answer, accounts_list: { profiles, active: null } },
    apply: () => {
      named();
      accountsStore.setState({ profiles, loaded: true });
    },
  });

const meta = {
  title: "Shell/TokensView",
  component: TokensView,
  args: { onBack: () => {} },
  render: (args) => (
    <div className="dp-glass-strong w-[380px] rounded-lg p-3">
      <TokensView {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "720px" } }, ...report(exampleTokenReport()) },
} satisfies Meta<typeof TokensView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A column a day, then by agent and by model. */
export const Report: Story = {};
/** Reading the logs. */
export const Loading: Story = { parameters: report(() => new Promise(() => {})) };
/** Nothing in 30 days. */
export const Empty: Story = { parameters: report({ days: [], sessions: [], models: [], filesScanned: 0, truncated: false }) };
/** The logs could not be read. */
export const Failed: Story = { parameters: report(fails("io", "Access is denied. (os error 5)")) };
/** With Claude profiles, it says only the default account is counted; a cut reading says so too. */
export const ProfilesAndCutReading: Story = {
  parameters: report({ ...exampleTokenReport(), truncated: true }, [{ id: "work", name: "Work", configDir: "D:/claude-work" }]),
};
