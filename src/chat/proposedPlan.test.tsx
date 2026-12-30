// @vitest-environment happy-dom
/** A plan proposed in Plan only: read on the card, and a yes that changes a permission only as the person pressed it. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { threadModeOf } from "@/engine/chatMode";
import { setChatMode } from "@/engine/chatModePicker";
import { sendChat } from "@/engine/chatSession";
import { feedInput, standingPlan } from "@/engine/chatView";
import { feedOf } from "@/engine/feed";
import { forgetQuestion, reflectQuestion } from "@/agents/textQuestions";
import { agentActivityStore, personActivities } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { textQuestionsStore } from "@/store/textQuestions";
import { askedInText } from "./askedInText";
import { chatWord } from "./chatWord";
import { goAhead } from "@/engine/planAnswer";
import { applyItem, emptyChat, type ChatState } from "@/engine/reducer";
import { setAnswerHold } from "@/lib/answerHold";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { ChatBody } from "./ChatBody";
import type { ChatActions, ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/chatModePicker", () => ({ setChatMode: vi.fn() }));
vi.mock("@/engine/chatSession", async (real) => ({ ...(await real<object>()), sendChat: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/chatMode", async (real) => ({ ...(await real<object>()), threadModeOf: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PLAN = "# The plan\n\n1. Add the table\n2. Build the page";
let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const run = (n: number, status: string) => event("run.updated", { id: `run-${n}`, ordinal: n, status });
const item = (n: number, at: number, type: string, more: Record<string, unknown>) => event("turn-item.updated", { id: `${type}-${n}-${at}`, type, runId: `run-${n}`, ordinal: n * 1000 + at, status: "completed", title: null, ...more });
const said = (n: number, at: number, role: "user" | "assistant", text: string) => [item(n, at, `${role}_message`, { messageId: `m-${n}-${at}` }), event("message.updated", { id: `m-${n}-${at}`, runId: `run-${n}`, role, text, streaming: false })];
/** As the engine sends them (t3 0.1.17, Claude): the call it refused, then the plan it took from it. */
const call = (n: number) => item(n, 2, "dynamic_tool", { toolName: "ExitPlanMode", input: { plan: PLAN }, status: "failed" });
const proposed = (n: number) => item(n, 3, "proposed_plan", { planId: "p", markdown: PLAN, streaming: false });
const chatWith = (...items: unknown[]): ChatState => items.reduce<ChatState>(applyItem, emptyChat);
const rowsOf = (chat: ChatState) => feedOf(feedInput(chat));
const planned = chatWith(run(1, "completed"), ...said(1, 1, "user", "Plan it"), call(1), proposed(1), ...said(1, 4, "assistant", "Have a look."));

let root: Root | undefined;
let host: HTMLDivElement;
async function body(extra: Partial<ChatShown>, actions: Partial<ChatActions> = {}) {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<ChatBody shown={shownOf(extra)} actions={{ ...actionsOf(), ...actions }} />));
}
const card = () => host.querySelector<HTMLElement>("[data-ask=plan]");
const buttons = () => [...card()!.querySelectorAll("button")].map((one) => one.textContent);
const press = (words: string) => act(async () => [...card()!.querySelectorAll("button")].find((one) => one.textContent === words)!.click());

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("a plan the agent proposes", () => {
  it("is a row of its own, once, and the call that wrote it is no failed step", () => {
    expect(rowsOf(planned).map((row) => row.kind)).toEqual(["message", "proposal", "message"]);
    expect(rowsOf(planned)[1]).toMatchObject({ markdown: PLAN });
  });

  it("is read from its call when the engine did not take it up", () => {
    expect(rowsOf(chatWith(run(1, "completed"), ...said(1, 1, "user", "Plan it"), call(1)))[1]).toMatchObject({ kind: "proposal", markdown: PLAN });
  });

  it("is the same row while nothing changed in it", () => {
    const rows = rowsOf(planned);
    expect(feedOf(feedInput(applyItem(planned, run(1, "completed"))), rows)[1]).toBe(rows[1]);
  });

  it("waits for an answer until the person writes or the agent works", () => {
    expect(standingPlan(planned)).toBe(rowsOf(planned)[1].id);
    expect(standingPlan(applyItem(planned, run(2, "running")))).toBeUndefined();
    const after = chatWith(run(1, "completed"), ...said(1, 1, "user", "Plan it"), proposed(1), run(2, "completed"), ...said(2, 1, "user", "Smaller"));
    expect(standingPlan(after)).toBeUndefined();
  });
});

describe("the plan on the card", () => {
  const rows = rowsOf(planned);
  const plan = rows[1].id;

  it("stands whole and drawn as text, with what the person can do next", async () => {
    await body({ rows, plan, mode: "plan", threadMode: "plan" }, { goAhead: vi.fn(() => Promise.resolve(true)) });
    const drawn = host.querySelector("[data-chat-proposal]")!;
    expect([...drawn.querySelectorAll("li")].map((one) => one.textContent)).toEqual(["Add the table", "Build the page"]);
    expect(host.textContent).not.toContain("failed");
    expect(buttons()).toEqual(["Change it", "Go ahead, edit files", "Go ahead, ask first"]);
    // What each allows comes in the app's hint, never in Windows' own.
    expect(host.querySelector("button[title]")).toBeNull();
    const hinted = [...host.querySelectorAll("button[data-slot=tooltip-trigger]")].map((one) => one.textContent);
    expect(hinted).toEqual(expect.arrayContaining(["Go ahead, edit files", "Go ahead, ask first"]));
  });

  it("gives the chat the permission the pressed button names, and no other", async () => {
    const yes = vi.fn((_mode: string) => Promise.resolve(false));
    await body({ rows, plan, mode: "plan", threadMode: "plan" }, { goAhead: yes });
    await press("Go ahead, ask first");
    await press("Go ahead, edit files");
    expect(yes.mock.calls).toEqual([["asks"], ["edits"]]);
  });

  it("keeps the permission of a chat the person took out of Plan only", async () => {
    const yes = vi.fn((_mode: string) => Promise.resolve(true));
    await body({ rows, plan, mode: "asks", threadMode: "asks" }, { goAhead: yes });
    expect(buttons()).toEqual(["Change it", "Go ahead"]);
    await press("Go ahead");
    expect(yes.mock.calls).toEqual([["asks"]]);
  });
});

describe("going ahead", () => {
  const card = (next?: "asks") => nodesStore.setState({ nodes: { ada: { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-ada", model: "m", mode: "plan", launched: true, ...(next ? { next } : {}) } } } } as never });
  beforeEach(() => {
    card();
    vi.mocked(threadModeOf).mockReturnValue("plan");
    vi.mocked(setChatMode).mockReset().mockResolvedValue(true);
    vi.mocked(sendChat).mockClear();
  });

  it("changes the permission through its picker first, then tells the agent", async () => {
    expect(await goAhead("ada", "asks")).toBe("done");
    expect(vi.mocked(setChatMode).mock.calls).toEqual([["ada", "asks"]]);
    expect(vi.mocked(setChatMode).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(sendChat).mock.invocationCallOrder[0]);
  });

  it("waits for the permission when it is taken a moment later", async () => {
    vi.mocked(setChatMode).mockImplementation(async () => (card("asks"), setTimeout(() => card(), 20), true));
    const went = goAhead("ada", "asks");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(sendChat).not.toHaveBeenCalled();
    expect(await went).toBe("done");
  });

  it("tells the agent nothing while the permission is not taken", async () => {
    vi.useFakeTimers();
    vi.mocked(setChatMode).mockImplementation(async () => (card("asks"), true));
    const went = goAhead("ada", "asks");
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await went).toBe("mode");
    vi.useRealTimers();
    vi.mocked(setChatMode).mockResolvedValue(false);
    expect(await goAhead("ada", "asks")).toBe("mode");
    expect(sendChat).not.toHaveBeenCalled();
  });

  it("changes nothing in a chat that is in that mode already", async () => {
    vi.mocked(threadModeOf).mockReturnValue("asks");
    expect(await goAhead("ada", "asks")).toBe("done");
    expect(setChatMode).not.toHaveBeenCalled();
  });
});

describe("a ready plan waits for the person, wherever the chat is listed", () => {
  const node = (more: object = {}) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", name: "Quill", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "t", model: "m" }, ...more } }) as NodeRecord;
  const readAs = (chat: ChatState) => {
    agentActivityStore.setState({ activities: { n: { activity: "idle", since: 1 } } });
    reflectQuestion("n", chat);
    return personActivities().n;
  };
  afterEach(() => {
    forgetQuestion("n");
    deciderWaitsStore.setState({ autonomous: {} });
    nodesStore.setState({ nodes: {} });
  });

  it("reads Waiting on the card's foot", () => {
    const rows = rowsOf(planned);
    expect(chatWord(shownOf({ rows, plan: rows[1].id }))).toEqual({ label: "Waiting", tone: "waiting" });
  });

  it("is a wait in the panel and the notifications, a sub-agent's and an autonomous agent's too: nobody else can press it", () => {
    for (const more of [{}, { spawnedBy: "boss" }]) {
      forgetQuestion("n");
      nodesStore.setState({ nodes: { n: node(more) } });
      expect(readAs(planned)).toMatchObject({ activity: "waiting", message: "Its plan is ready" });
    }
    deciderWaitsStore.setState({ autonomous: { n: true } });
    expect(personActivities().n).toMatchObject({ activity: "waiting" });
    // Its agent is at rest all the same: a message reaches it.
    expect(agentActivityStore.getState().activities.n.activity).toBe("idle");
  });

  it("is over once the person wrote, and is no question to answer Yes to", () => {
    nodesStore.setState({ nodes: { n: node() } });
    expect(readAs(planned)?.asks).toBeUndefined();
    expect(askedInText(textQuestionsStore.getState().asks.n, false, "idle")).toBeUndefined();
    const after = chatWith(run(1, "completed"), ...said(1, 1, "user", "Plan it"), proposed(1), run(2, "completed"), ...said(2, 1, "user", "Smaller"), ...said(2, 2, "assistant", "Done."));
    expect(readAs(after)).toMatchObject({ activity: "idle" });
  });
});
