/*
 * The corner widget's snapshot: two agents waiting, three notifications unread.
 */
import type { WidgetSnapshot } from "@/widget/snapshot";

const min = (m: number) => Date.now() - m * 60_000;

export function exampleSnapshot(patch: Partial<WidgetSnapshot> = {}): WidgetSnapshot {
  const waiting: WidgetSnapshot["waiting"] = [
    { nodeId: "t-thor", title: "Thor · Waiting", detail: "Run the migration on the staging database?", where: "example-project › Workspace 1", since: min(2) },
    { nodeId: "t-loki", title: "Loki · Waiting", detail: "Keep the old settings file, or move it?", where: "dummyPlane › Workspace 1", since: min(9) },
  ];
  const unread: WidgetSnapshot["unread"] = [
    { id: "n1", type: "question", tone: "warning", title: "Sif asks a question", detail: "Which of the two parsers should stay?", label: "", where: "example-index › Workspace 1", at: min(4) },
    { id: "n2", type: "finished", tone: "success", title: "Wanda · Done", detail: "Docs check: 4 links fixed, 1 left.", label: "", where: "example-project › Workspace 1", at: min(12) },
    { id: "n3", type: "finished", tone: "plain", title: "Storm · Ready", label: "", where: "example-project › Workspace 1", at: min(25) },
  ];
  return { palette: "expressive", scheme: "dark", waiting, waitingTotal: waiting.length, unread, unreadTotal: unread.length, ...patch };
}
