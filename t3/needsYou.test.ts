import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { needsYou, rowStatus, stillFailed, waitsHeard } from "./needsYou";

describe("a row says what the chat's card says", () => {
  const failed = { latestRun: { status: "failed" } };

  it("a failure stays once it was seen, until the chat runs again or is settled", () => {
    expect(rowStatus("ready", failed)).toBe("failed");
    expect(rowStatus("ready", { ...failed, settledOverride: "settled" })).toBe("ready");
    expect(rowStatus("working", failed)).toBe("working");
    expect(rowStatus("ready", { latestRun: { status: "completed" } })).toBe("ready");
    expect(rowStatus("ready", { latestRun: null })).toBe("ready");
    expect(stillFailed({ latestRun: { status: "interrupted" } })).toBe(false);
  });

  it("only a chat that needs the person keeps its full strength", () => {
    expect(["approval", "input", "request", "failed"].every(needsYou)).toBe(true);
    expect(["working", "waiting", "preparing", "ready", "limited", "offline"].some(needsYou)).toBe(false);
  });

  it("counts what the app alone knows to wait, and answers the same list while it says the same", () => {
    const waits = waitsHeard();
    const agents = [{ threadId: "b", waiting: "Approve the setup" }, { threadId: "a", asks: { key: "k" } }, { threadId: "c" }, { threadId: "d", blocked: { title: "Blocked" } }, { threadId: "e", plan: true as const }];
    const first = waits(agents);
    expect(first).toEqual(["a", "b", "d", "e"]);
    expect(waits([...agents].reverse())).toBe(first);
    expect(waits([{ threadId: "c" }])).toEqual([]);
  });
});

describe("the page asks this wherever it says how a chat stands", () => {
  const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
  const put = (file: string) => (patches[file]?.edits ?? []).map(([, to]) => to).join("\n");
  const state = "packages/client-runtime/src/state/";
  const web = "apps/web/src/components/";

  it.each([
    ["the rows", `${state}threadStatus.ts`, [".rowStatus(", ".needsYou(input.status)"]],
    ["who waits by the app's word", `${state}threadShell.ts`, ["bridge.waits()", "get(dpWaitsAtom)"]],
    ["the command search", `${web}Sidebar.logic.ts`, [".stillFailed(thread)"]],
    ["the sidebar's search results", `${web}sidebar/SidebarThreadRow.tsx`, ["dpNeeds?.label ?? null", "<span data-dp-needs"]],
    ["a folded group", `${web}Sidebar.tsx`, ["thread.pendingSubagentRequest != null"]],
    ["the archive", `${web}settings/ArchivedThreadsPanel.tsx`, ["<DpNeeds thread={thread} />"]],
  ])("%s", (_what, file, asks) => {
    for (const ask of asks) expect(put(file)).toContain(ask);
  });
});
