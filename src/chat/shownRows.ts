import type { FeedRow } from "@/engine/feed";
import type { ToolCalls } from "@/settings/chatSettings";
import { stepRuns } from "./stepWords";

/**
 * A chat's rows as Settings > Chat > Tool calls draws them, on the card as in the Chat view: every step; the failed ones and
 * the one under way ("hide successful"); none; or, "zen", none and each run's last answer alone. Approvals, questions,
 * errors and what the person wrote always show.
 */
export function rowsShown(rows: readonly FeedRow[], tools: ToolCalls, failed: (stepId: string) => boolean): readonly FeedRow[] {
  if (tools === "showAll") return rows;
  const answers = new Map<number, string>();
  if (tools === "zen") for (const row of rows) if (row.kind === "message" && row.entry.role === "assistant") answers.set(row.entry.run, row.id);
  return rows.flatMap((row): FeedRow[] => {
    if (row.kind === "message" && tools === "zen" && row.entry.role === "assistant") return answers.get(row.entry.run) === row.id ? [row] : [];
    if (row.kind !== "work") return [row];
    const steps = tools === "hideSuccessful" ? row.steps.filter((step) => stepRuns(step) || failed(step.id)) : [];
    if (steps.length === row.steps.length) return [row];
    // Nothing left to list: a run at work still says that it thinks.
    return steps.length > 0 || row.live ? [{ ...row, steps }] : [];
  });
}
