/*
 * Cases ported from T3 Code v0.1.16, packages/client-runtime/src/work-log/threadFeed.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { feedOf, type FeedInput, type FeedRow } from "../feed";
import { emptyChat, type ChatEntry, type ChatMessage, type ChatNotice, type ChatRequestLine, type ChatState, type ChatTool } from "../reducer";

const ask = (id: string, run = 1): ChatMessage => ({ kind: "message", id, role: "user", text: `Question ${id}`, streaming: false, run, at: 0 });
const say = (id: string, text = `Answer ${id}`, run = 1): ChatMessage => ({ kind: "message", id, role: "assistant", text, streaming: false, run, at: 0 });
const step = (id: string, extra: Partial<ChatTool> = {}): ChatTool => ({ kind: "tool", id, type: "command_execution", title: null, input: "ls", status: "completed", run: 1, at: 0, ...extra });
const subagent = (id: string, status = "running", run = 1) => step(id, { type: "subagent", input: undefined, status, run });
const todoList = (id: string) => step(id, { type: "todo_list", input: undefined });

/** A chat holding `entries` in the engine's order; `runs` is each run's status by ordinal. */
const chat = (entries: ChatEntry[], runs: Record<number, string> = { 1: "completed" }): ChatState => {
  // Each takes its place from the list, in the object itself: a row's entry must stay the same object between calls.
  entries.forEach((entry, place) => (entry.at = place));
  return {
    ...emptyChat,
    launched: true,
    entries,
    runs: Object.fromEntries(Object.entries(runs).map(([ordinal, status]) => [`run-${ordinal}`, { id: `run-${ordinal}`, ordinal: Number(ordinal), status, begun: true }])),
  };
};
const linked = (...ids: string[]): FeedInput["agents"] => Object.fromEntries(ids.map((id) => [id, { title: `Task ${id}`, childThreadId: `child-${id}` }]));
const at = (second: number) => `2026-06-20T00:00:0${second}.000Z`;
const span = (from: number, to: number) => ({ startedAt: at(from), completedAt: at(to) });

/** The list as a person scans it: a message by its id, any other row by its kind and what it holds. */
const shape = (rows: readonly FeedRow[]) =>
  rows.map((row) => {
    if (row.kind === "message") return row.id;
    if (row.kind === "work") return `work:${row.steps.map((each) => each.id).join("+")}`;
    if (row.kind === "agents") return `agents:${row.agents.map((agent) => agent.id).join("+")}`;
    return `${row.kind}:${row.id}`;
  });
const messages = (rows: readonly FeedRow[]) => rows.flatMap((row) => (row.kind === "message" ? [row.id] : []));
const work = (rows: readonly FeedRow[]) => rows.flatMap((row) => (row.kind === "work" ? [row] : []));
const lives = (rows: readonly FeedRow[]) => work(rows).map((row) => row.live);

describe("what the chat view lists", () => {
  it("keeps the engine's order, whatever the clocks say", () => {
    const state = chat([ask("q"), step("cmd"), say("answer")]);
    const rows = feedOf({ state, times: { q: span(3, 3), cmd: span(1, 1), answer: span(2, 2) } });
    expect(shape(rows)).toEqual(["q", "work:cmd", "answer"]);
  });

  it("shows a question and its answer alone, with no empty row of work between them", () => {
    expect(shape(feedOf({ state: chat([ask("q"), say("answer")]) }))).toEqual(["q", "answer"]);
  });

  it("folds progress messages and steps into one row once the run ends, the final answer staying in view", () => {
    const state = chat([ask("q"), say("opening", "I will check the configuration."), step("check"), say("middle", "It is valid; building next."), step("build"), say("answer")]);
    const rows = feedOf({ state });
    expect(shape(rows)).toEqual(["q", "work:opening+check+middle+build", "answer"]);
    expect(lives(rows)).toEqual([false]);
    // Folded, not lost: opening the row still shows what the agent said on the way.
    expect(work(rows)[0].steps[0]).toMatchObject({ type: "assistant_message", title: "I will check the configuration." });
  });

  it("shows every progress message and the steps live while the run still works", () => {
    const reply = { ...say("answer"), streaming: true };
    const state = chat([ask("q"), say("opening"), step("check"), say("middle"), step("read"), step("build", { status: "running" }), reply], { 1: "running" });
    const rows = feedOf({ state });
    expect(shape(rows)).toEqual(["q", "opening", "work:check", "middle", "work:read+build", "answer"]);
    expect(lives(rows)).toEqual([true, true]);
  });

  it("folds progress notes even when the run used no tool", () => {
    const state = chat([ask("q"), say("note", "The result is ready."), say("answer")]);
    expect(shape(feedOf({ state }))).toEqual(["q", "work:note", "answer"]);
  });

  it("keeps a long answer in view when only a short sign-off follows it", () => {
    const summary = say(
      "summary",
      "All three reports are fixed: the login redirect keeps the page you came from, the export now names its file by date, and the list no longer jumps when a row is renamed. Each has a test, and the suite passes on this branch.",
    );
    const signOff = say("sign-off", "Watching it. I'll continue when checks arrive.");
    const watching = step("watch", { type: "dynamic_tool", toolName: "mcp__example-project__watch_pull_request" });
    expect(messages(feedOf({ state: chat([ask("q"), step("cmd"), summary, watching, signOff]) }))).toEqual(["q", "summary", "sign-off"]);
    // With real work after it, the same text was only a note on the way.
    expect(messages(feedOf({ state: chat([ask("q"), step("cmd"), summary, step("more"), signOff]) }))).toEqual(["q", "sign-off"]);
  });

  it("splits a run's work in two where the person steered it", () => {
    const state = chat([ask("q"), step("first"), ask("steer"), step("second"), say("note"), say("answer")]);
    expect(shape(feedOf({ state }))).toEqual(["q", "work:first", "steer", "work:second+note", "answer"]);
  });

  it("keeps each turn's work between its own question and answer", () => {
    const state = chat([ask("q1"), step("c1"), say("a1"), ask("q2", 2), step("c2", { run: 2 }), say("a2", "Done", 2)], { 1: "completed", 2: "completed" });
    expect(shape(feedOf({ state }))).toEqual(["q1", "work:c1", "a1", "q2", "work:c2", "a2"]);
  });

  it("shows the turn under way as live, in its own place, and the ones before it as done", () => {
    const state = chat([ask("q1"), step("c1"), say("a1"), ask("q2", 2), step("c2", { run: 2 })], { 1: "completed", 2: "running" });
    const rows = feedOf({ state });
    expect(shape(rows)).toEqual(["q1", "work:c1", "a1", "q2", "work:c2"]);
    expect(lives(rows)).toEqual([false, true]);
  });

  it("says how long the work took, and nothing when the engine sent no times", () => {
    const state = chat([ask("q"), step("cmd"), say("answer")]);
    expect(work(feedOf({ state, times: { cmd: span(2, 5), answer: span(5, 5) } }))[0].ms).toBe(3000);
    expect(work(feedOf({ state }))[0].ms).toBeNull();
  });

  it("times a turn's work from its own rows, not from another turn's question above it", () => {
    const state = chat([ask("q"), step("cmd", { run: 2 }), say("answer", "Done", 2)], { 1: "completed", 2: "completed" });
    const rows = feedOf({ state, times: { q: span(1, 1), cmd: span(2, 2), answer: span(3, 3) } });
    expect(work(rows)[0].ms).toBe(1000);
  });

  it("drops a blank reply", () => {
    const state = chat([ask("q"), step("cmd"), say("answer"), say("blank", "   ")]);
    expect(shape(feedOf({ state }))).toEqual(["q", "work:cmd", "answer"]);
  });

  it("hides a reply the agent withdrew, once its replacement came", () => {
    const state = chat([ask("q"), say("withdrawn", ""), say("answer", "Done")]);
    expect(shape(feedOf({ state }))).toEqual(["q", "answer"]);
  });

  it("groups sub-agents only when they are neighbours in the same run", () => {
    const state = chat([ask("q"), subagent("a"), subagent("b"), step("cmd"), subagent("c"), subagent("d", "running", 2)], { 1: "running", 2: "running" });
    const rows = feedOf({ state, agents: linked("a", "b", "c", "d") });
    expect(shape(rows)).toEqual(["q", "agents:a+b", "work:cmd", "agents:c", "agents:d"]);
  });

  it("says how each sub-agent stands, and keeps the link to its own chat", () => {
    const state = chat([ask("q"), subagent("a"), subagent("b", "completed"), subagent("c", "failed")], { 1: "running" });
    const rows = feedOf({ state, agents: { ...linked("a", "b"), c: { title: "Task c", childThreadId: null } } });
    expect(rows.flatMap((row) => (row.kind === "agents" ? row.agents : []))).toEqual([
      { id: "a", title: "Task a", status: "running", childThreadId: "child-a" },
      { id: "b", title: "Task b", status: "done", childThreadId: "child-b" },
      { id: "c", title: "Task c", status: "failed", childThreadId: null },
    ]);
  });

  it("keeps a sub-agent that still runs in view after its run ended", () => {
    const state = chat([ask("q"), step("cmd"), subagent("a"), say("answer")]);
    expect(shape(feedOf({ state, agents: linked("a") }))).toEqual(["q", "work:cmd", "agents:a", "answer"]);
  });

  it("keeps the plan in view when the work around it folds", () => {
    const state = chat([ask("q"), todoList("plan"), step("cmd"), say("answer")]);
    const rows = feedOf({
      state,
      plans: {
        plan: [
          { text: "Read the code", status: "completed" },
          { text: "Fix the bug", status: "running" },
          { text: "Run the tests", status: "pending" },
        ],
      },
    });
    expect(shape(rows)).toEqual(["q", "plan:plan", "work:cmd", "answer"]);
    expect(rows[1]).toEqual({
      kind: "plan",
      id: "plan",
      steps: [
        { title: "Read the code", state: "done" },
        { title: "Fix the bug", state: "doing" },
        { title: "Run the tests", state: "todo" },
      ],
    });
  });

  it("names a command that has no words by how it stands", () => {
    const wordless = (status: string) => step("cmd", { title: "Ran command", input: undefined, status });
    expect(work(feedOf({ state: chat([ask("q"), wordless("running")], { 1: "running" }) }))[0].steps[0].title).toBe("Running command");
    expect(work(feedOf({ state: chat([ask("q"), wordless("completed"), say("answer")]) }))[0].steps[0].title).toBe("Ran command");
  });

  it("counts every file of a change", () => {
    const state = chat([ask("q"), step("edit", { type: "file_change", input: undefined, fileName: "src/a.ts" }), say("answer")]);
    const rows = feedOf({ state, changes: { edit: ["src/a.ts", "src/b.ts", "src/renamed.ts"] } });
    expect(work(rows)[0].files).toBe(3);
  });

  it("counts a file changed twice once", () => {
    const edit = (id: string, fileName: string) => step(id, { type: "file_change", input: undefined, fileName });
    const state = chat([ask("q"), edit("one", "src/a.ts"), edit("two", "src/a.ts"), edit("three", "src/b.ts"), say("answer")]);
    expect(work(feedOf({ state }))[0].files).toBe(2);
  });

  it("says it is thinking only while there is nothing else to show", () => {
    const waiting = feedOf({ state: chat([ask("q")], { 1: "running" }) });
    expect(shape(waiting)).toEqual(["q", "work:"]);
    expect(lives(waiting)).toEqual([true]);
    expect(shape(feedOf({ state: chat([ask("q"), step("cmd", { status: "running" })], { 1: "running" }) }))).toEqual(["q", "work:cmd"]);
    expect(shape(feedOf({ state: chat([ask("q"), { ...say("reply"), streaming: true }], { 1: "running" }) }))).toEqual(["q", "reply"]);
    expect(shape(feedOf({ state: chat([ask("q")]) }))).toEqual(["q"]);
  });

  it("keeps a notice the engine wrote in view after the run ends", () => {
    const notice: ChatNotice = { kind: "notice", id: "sign-in", type: "system_notice", text: "A tool server needs a sign-in", status: "completed", run: 1, at: 0 };
    const state = chat([ask("q"), notice, step("cmd"), say("answer")]);
    expect(shape(feedOf({ state }))).toEqual(["q", "notice:sign-in", "work:cmd", "answer"]);
  });

  it("shows where the agent asked for leave, after the steps that led there", () => {
    const request: ChatRequestLine = { kind: "request", id: "leave", requestId: "request-1", requestKind: "command", run: 1, at: 0 };
    const state = chat([ask("q"), step("cmd"), request], { 1: "running" });
    expect(shape(feedOf({ state }))).toEqual(["q", "work:cmd", "request:leave"]);
  });

  it("leaves unchanged rows the same objects while the reply streams", () => {
    const reply = { ...say("reply", "Still"), streaming: true };
    const before = [ask("q"), todoList("plan"), subagent("a"), step("cmd"), reply];
    const input = { agents: linked("a"), plans: { plan: [{ text: "Fix the bug", status: "running" as const }] } };
    const first = feedOf({ ...input, state: chat(before, { 1: "running" }) });
    const grown = [...before.slice(0, -1), { ...reply, text: "Still working" }];
    const next = feedOf({ ...input, state: chat(grown, { 1: "running" }) }, first);
    expect(shape(next)).toEqual(["q", "plan:plan", "agents:a", "work:cmd", "reply"]);
    first.slice(0, -1).forEach((row, index) => expect(next[index]).toBe(row));
    expect(next[4]).not.toBe(first[4]);
    expect(next[4]).toMatchObject({ entry: { text: "Still working" } });
  });

  it("gives a row anew when a step or a sub-agent in it moved on", () => {
    const question = ask("q");
    const agent = subagent("a");
    const command = step("cmd", { status: "running" });
    const first = feedOf({ state: chat([question, agent, command], { 1: "running" }), agents: linked("a") });
    const moved = chat([question, { ...agent, status: "completed" }, { ...command, status: "completed" }], { 1: "running" });
    const next = feedOf({ state: moved, agents: linked("a") }, first);
    expect(next[1]).toMatchObject({ agents: [{ status: "done" }] });
    expect(work(next)[0].steps[0].status).toBe("completed");
  });
});
