import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stateWords } from "../src/agents/messages";
import { messages } from "../src/i18n";
import { DOT_OF_TONE } from "../src/nodes/terminal/StatusDot";
import { restOf } from "./finished";
import { dotOf, inkOf, markOf, needsYou, nowKey, rowStatus, standOf, STATE_WORDS, statusNow, stillFailed, waitsHeard } from "./needsYou";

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
    ["the command search", `${web}Sidebar.logic.ts`, [".stillFailed(thread)", 'msg("Waiting")', 'msg("Ready")']],
    ["the sidebar's search results", `${web}sidebar/SidebarThreadRow.tsx`, ["dpNeeds?.label ?? null", "<span data-dp-needs", ".rowNeeds("]],
    ["the list's rows", `${web}sidebar/SidebarThreadRow.tsx`, ["dpBridge.rowStand(thread.id, status, dpTheirs, dpSaid)"]],
    ["a folded group", `${web}Sidebar.tsx`, ["thread.pendingSubagentRequest != null"]],
    ["the archive", `${web}settings/ArchivedThreadsPanel.tsx`, ["<DpNeeds thread={thread} />"]],
  ])("%s", (_what, file, asks) => {
    for (const ask of asks) expect(put(file)).toContain(ask);
  });
});

describe("one table says a chat's state in both views", () => {
  const words = STATE_WORDS;

  it("Ready once a turn is over, Waiting for a question and for an approval, Failed until it runs again", () => {
    expect(standOf("ready", undefined, words)).toEqual({ word: "Ready", dot: "idle" });
    for (const asks of ["approval", "input", "request"]) expect(standOf(asks, undefined, words)).toEqual({ word: "Waiting", dot: "waiting" });
    expect(standOf("failed", undefined, words)).toEqual({ word: "Failed", dot: "error" });
    for (const busy of ["working", "preparing", "waiting"]) expect(standOf(busy, undefined, words)).toEqual({ word: "Working", dot: "working" });
  });

  it("says the app's word for the chat, the one its card says", () => {
    const done = { word: "Done", dot: "done" } as const;
    expect(standOf("ready", done, words)).toBe(done);
    expect(standOf("ready", { word: "Asleep", dot: "asleep" }, words)?.word).toBe("Asleep");
    expect(standOf("ready", { word: "Blocked", dot: "waiting" }, words)?.word).toBe("Blocked");
    expect(standOf("approval", { word: "With the Decider", dot: "working" }, words)?.word).toBe("With the Decider");
  });

  it("lets no word of a chat at rest hide what the page hears first", () => {
    const done = { word: "Done", dot: "done" } as const;
    expect(standOf("input", done, words)?.word).toBe("Waiting");
    expect(standOf("failed", done, words)?.word).toBe("Failed");
    expect(standOf("working", done, words)?.word).toBe("Working");
  });

  it("leaves the page its own word for its connection and for a usage limit", () => {
    for (const own of ["connecting", "reconnecting", "offline", "limited"]) expect(standOf(own, undefined, words)).toBeNull();
  });

  it("is the app's table: the same words, and a colour only for what asks", () => {
    const app = messages(stateWords);
    expect(STATE_WORDS).toEqual({ ready: app.ready, working: app.working, waiting: app.waiting, failed: app.failed });
    expect([inkOf("waiting"), inkOf("error")]).toEqual(["text-warning-foreground", "text-error-foreground"]);
    for (const quiet of ["idle", "done", "working", "asleep", "stopped"] as const) expect(inkOf(quiet)).toBe("text-muted-foreground");
    expect(markOf("asleep")).toBe("dp-state dp-state-asleep");
  });

  it("gives every row one dot: the word's state, or the nearest shape for the page's own words", () => {
    expect(dotOf("ready", undefined, words)).toBe("idle");
    expect(dotOf("ready", { word: "Asleep", dot: "asleep" }, words)).toBe("asleep");
    expect(dotOf("approval", { word: "Ready", dot: "idle" }, words)).toBe("waiting");
    expect(dotOf("limited", undefined, words)).toBe("waiting");
    for (const link of ["connecting", "reconnecting", "offline"]) expect(dotOf(link, undefined, words)).toBe("starting");
  });

  it("draws every mark the app has", () => {
    const css = readFileSync(join(__dirname, "parts.css"), "utf8");
    for (const dot of new Set(Object.values(DOT_OF_TONE))) expect(css).toContain(`.dp-state-${dot}::before`);
  });
});

describe("a sub-agent whose run ended well and whose report says it failed", () => {
  const failed = { word: "Failed", dot: "error" } as const;
  const done = { word: "Done", dot: "done" } as const;
  const chat = (id: string) => ({ id, group: { id: "g" }, latestRun: { status: "completed" } });

  it("is not folded away as finished: its row says Failed", () => {
    const said = new Map([["ann", failed], ["bob", done], ["cid", done]]);
    const active = [chat("boss"), chat("ann"), chat("bob"), chat("cid")];
    const { folded } = restOf(
      { pinned: [], active, settled: [], threads: active },
      { parents: new Map([["ann", "boss"], ["bob", "boss"], ["cid", "boss"]]), carded: () => true, statusOf: ({ id }) => statusNow("ready", said.get(id)), open: null },
    );
    expect([...folded]).toEqual(["bob", "cid"]);
  });

  it("the page's own word comes first where it has one, and the list draws anew only when one comes or goes", () => {
    expect(statusNow("input", done)).toBe("input");
    expect(statusNow("ready", undefined)).toBe("ready");
    const key = nowKey([{ threadId: "b", said: failed }, { threadId: "a", said: { word: "Working", dot: "working" } }, { threadId: "c", said: done }, { threadId: "d" }]);
    expect(key).toBe("a b");
    const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
    const put = patches["apps/web/src/components/Sidebar.tsx"].edits.map(([, to]) => to).join("\n");
    expect(put).toContain("dpAtRest(dpPartition, threads, routeRowThreadKey, dpNow)");
    expect(put).toContain("dpBridge?.nowKey()");
  });
});
