// @vitest-environment happy-dom
/** The agent's own sub-agents on a card: opened in place, and their answers said to be theirs, as the engine sends them (t3 0.1.17). */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { feedInput } from "@/engine/chatView";
import { feedOf } from "@/engine/feed";
import { applyItem, emptyChat, type ChatState } from "@/engine/reducer";
import { detailOf } from "@/engine/toolResult";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANSWER = "The docs are fine: **three** pages.";
let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const helper = (more: Record<string, unknown> = {}) => event("turn-item.updated", { id: "helper", type: "subagent", runId: "r1", ordinal: 1_000_002, status: "completed", title: "Look at the docs", prompt: "Read the docs", childThreadId: "child-1", result: ANSWER, ...more });
const back = (outcome = "completed") => [
  event("run.updated", { id: "r2", ordinal: 2, status: "completed" }),
  event("message.updated", { id: "message:t:1", runId: "r2", role: "user", text: ANSWER, createdBy: "agent", streaming: false }),
  event("turn-item.updated", { id: "turn-item:message:message%3At%3A1", type: "notification", runId: "r2", ordinal: 2_000_001, status: "completed", title: null, source: { kind: "background_task", work: "subagent", childThreadId: "child-1" }, outcome, summary: "Finished" }),
];
const chatWith = (...items: unknown[]) => [event("run.updated", { id: "r1", ordinal: 1, status: "completed" }), ...items].reduce<ChatState>(applyItem, emptyChat);
const rowsOf = (chat: ChatState) => feedOf(feedInput(chat));

let root: Root;
let host: HTMLDivElement;
async function draw(chat: ChatState) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<ChatBody shown={shownOf({ rows: rowsOf(chat), canGoBack: () => true })} actions={actionsOf()} />));
}
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("opens a sub-agent on what it was asked and what it answered", async () => {
  await draw(chatWith(helper()));
  const row = host.querySelector<HTMLButtonElement>("[data-chat-agents] button")!;
  expect(row.getAttribute("aria-expanded")).toBe("false");
  await act(async () => row.click());
  const opened = host.querySelector("[data-chat-agents] dl")!;
  expect(opened.textContent).toBe("AskedRead the docsAnsweredThe docs are fine: three pages.");
  expect(opened.querySelector("strong")!.textContent).toBe("three");
  await act(async () => row.click());
  expect(host.querySelector("[data-chat-agents] dl")).toBeNull();
});

it("has nothing to press on one that says nothing of itself", async () => {
  await draw(chatWith(helper({ prompt: "", result: null })));
  expect(host.querySelector("[data-chat-agents]")!.textContent).toContain("Look at the docs");
  expect(host.querySelector("[data-chat-agents] button")).toBeNull();
});

it("says a sub-agent's answer is its own, not dummyPlane's", async () => {
  await draw(chatWith(helper(), ...back()));
  const said = host.querySelector('[data-chat-sender="agent"]')!;
  expect(said.textContent).toContain("Look at the docs");
  expect(said.textContent).toContain("sub-agent, answered");
  expect(said.textContent).toContain("three");
  expect(host.querySelector('[data-chat-sender="app"]')).toBeNull();
});

it("says it of one that failed, and of one the chat no longer holds", async () => {
  await draw(chatWith(...back("failed")));
  expect(host.querySelector('[data-chat-sender="agent"]')!.textContent).toMatch(/Sub-agent.*failed/);
});

it("keeps the answer's row the same while nothing of it changed", () => {
  const chat = chatWith(helper(), ...back());
  const rows = rowsOf(chat);
  const next = applyItem(chat, event("run.updated", { id: "r3", ordinal: 3, status: "running" }));
  expect(feedOf(feedInput(next), rows).find((row) => row.id === "message:t:1")).toBe(rows.find((row) => row.id === "message:t:1"));
});

it("opens a search on the files it found, never on its raw answer", () => {
  const found = { filenames: ["src\\auth\\guard.ts"], durationMs: 45, numFiles: 1, truncated: false, totalMatches: 1, countIsComplete: true };
  expect(detailOf({ type: "dynamic_tool", input: { pattern: "**/*.ts" }, output: found })).toEqual({ kind: "matches", files: [{ path: "src\\auth\\guard.ts", matches: [] }] });
  expect(detailOf({ type: "dynamic_tool", output: { ...found, filenames: [], numFiles: 0 } })).toEqual({ kind: "matches", files: [] });
  expect(detailOf({ type: "dynamic_tool", output: { mode: "content", numFiles: 0, filenames: [], content: "a.ts:7: x", numLines: 1 } })).toEqual({ kind: "text", text: "a.ts:7: x" });
  // Another tool's answer is not taken for a search.
  expect(detailOf({ type: "dynamic_tool", output: { filenames: ["a"], other: 1 } })).toMatchObject({ kind: "text" });
});
