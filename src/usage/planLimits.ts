import { useAccounts } from "@/accounts/store";
import { sessionOf, useNodes, type NodeRecord } from "@/store/nodes";
import { shownAccount, type Limits } from "./usage";
import { useUsage } from "./usageStore";

/** The profile a terminal's Claude runs with: the one it was launched with while it runs, "" for the default one. */
function profileOf(record: NodeRecord | undefined): string {
  const session = sessionOf(record);
  return session?.launched?.accountId ?? session?.accountId ?? "";
}

/**
 * The plan's limits of the account the meter shows (`shownAccount`): the title bar's meter, and the overnight
 * check's warning, read the same account. Null before its first answer.
 */
export function usePlanLimits(): Limits | null {
  const active = useAccounts((s) => s.active ?? "");
  const nodes = useNodes((s) => s.nodes);
  return useUsage((s) => {
    const account = shownAccount(s.nodeAccounts, (nodeId) => profileOf(nodes[nodeId]) === active);
    return account === null ? null : (s.accountLimits[account] ?? null);
  });
}
