import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures } from "@sb/fixtures";
import { exampleTokenReport, seedUsage, type UsageSeed } from "@sb/fixtures/shell";
import { usageReadStore, type UsageRead } from "@/engine/usageRead";
import { dayAfter, dayOf, spendingOf, summaryInput } from "./spending";
import { spendingStore } from "./spendingStore";
import { UsageWorkspace } from "./UsagePage";

/** The Usage page: the limits, what was spent, and the rest folded. */
const meta = {
  title: "Usage/UsagePage",
  component: UsageWorkspace,
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-full rounded-none border-0" style={{ height: 860 }}>
        <Story />
      </div>
    ),
  ],
  parameters: { pad: 0, docs: { story: { height: "860px" } } },
} satisfies Meta<typeof UsageWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Thirty days of an engine's count: quiet weekends, one busy day, four models. */
function exampleSpending(now = Date.now()) {
  const load = [5, 8, 11, 9, 3, 0, 2, 12, 14, 17, 15, 6, 1, 4, 16, 20, 13, 24, 11, 2, 0, 10, 13, 18, 9, 3, 5, 12, 19, 15];
  const models: [string, number, number][] = [["claude-fable-5-2", 0.14, 4.7], ["claude-opus-5-6", 0.42, 1.5], ["claude-sonnet-5-6", 0.37, 0.6], ["claude-haiku-5-5", 0.07, 0.2]];
  const input = summaryInput(30, now);
  const buckets = load.flatMap((n, i) =>
    models.map(([model, share, price]) => ({ day: dayAfter(dayOf(now), i - 29), provider: "claude", model, totals: { cachedInputTokens: Math.round(n * share * 100_000) }, costUsd: (n * share * price) / 10, records: 1, unpricedRecords: 0 })),
  );
  return spendingOf({ readAt: new Date(now - 120_000).toISOString(), buckets, sources: [{ status: "ok" }], pricing: { status: "fresh" } }, input);
}

function page(answer: UsageRead | null, seed: UsageSeed, spent = true) {
  return withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    ipc: { token_usage: exampleTokenReport() },
    apply: () => {
      seedUsage(seed);
      usageReadStore.setState({ answer });
      spendingStore.setState({ period: 30, read: spent ? { 30: exampleSpending() } : {}, reading: {}, failed: {} });
    },
  });
}

export const Read: Story = { parameters: page("allowed", { claude: { session: 42, week: 31, fable: 18 }, codex: true }) };
/** A limit nearly reached, another reached: said in words beside its bar. */
export const NearTheLimits: Story = { parameters: page("allowed", { claude: { session: 100, week: 92, fable: 71 } }) };
/** Nothing known: the question is the page. */
export const Asked: Story = { parameters: page(null, { none: true }, false) };
/** The terminals told their limits: the question stands where the spending would. */
export const AskedUnderLimits: Story = { parameters: page(null, { claude: { session: 42, week: 31 } }, false) };
export const NotNow: Story = { parameters: page("denied", { claude: { session: 42, week: 31 } }, false) };
