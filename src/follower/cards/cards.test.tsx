// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import type { NodeKind } from "@/canvas/nodeElement";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setHost } from "@/host";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { setAnswerHold } from "@/lib/answerHold";
import { actWith, type Actor } from "../acts";
import { followerHost } from "../host";
import { mirrorStore } from "../mirror";
import { routeStore } from "../route";
import { NodeCard } from "./NodeCard";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
const crashed = vi.fn();

beforeEach(() => {
  setHost(followerHost({ call: async () => ({ text: "const a = 1;", version: "1" }), onEvent: () => () => undefined }));
  vi.spyOn(console, "error").mockImplementation(crashed);
  crashed.mockClear();
  nodesStore.setState({ nodes: {} });
  mirrorStore.setState({ chats: {} });
  agentActivityStore.setState({ activities: {} });
  routeStore.setState({ projectId: "p", canvasId: "c", page: null, threadId: null }, true);
  canvasStore.getState().setView({ ...canvasStore.getState().view, zoom: 1 });
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.restoreAllMocks();
});

const agent = { title: "Fix the sign-in", name: "Hulk", agent: "claude", cwd: "C:/p", shell: "default", command: "" };
const chat = { ...agent, engine: { threadId: "t1", model: "m" } };
const RECORDS: Record<string, { kind: NodeKind; payload: object; reads: string[]; buttons: string[] }> = {
  terminal: { kind: "terminal", payload: { ...agent, lastReport: { status: "done", summary: "All **green**" } }, reads: ["Hulk", "All green", "Its terminal is on the PC"], buttons: [""] },
  chat: { kind: "terminal", payload: chat, reads: ["Hulk", "Fix the sign-in", "the last words"], buttons: ["", "", "", "Open chat"] },
  fleet: { kind: "fleet", payload: { name: "Night team", session: chat, mission: { state: "en_cours", maxAgents: 2, task: "Rework the sign-in", members: [], queue: [{ title: "Docs", brief: "", budgetMin: 1 }] } }, reads: ["Night team", "Rework the sign-in", "1 task waits"], buttons: ["", "", "", "Open chat"] },
  board: { kind: "kanban", payload: { title: "Plan", columns: [{ id: "a", title: "To do", cardIds: ["x"] }], cards: { x: { id: "x", title: "Write it", notes: "soon", priority: "high", agent: "Hulk" } } }, reads: ["Plan", "To do", "Write it", "soon", "High", "Hulk"], buttons: ["", "", "Write it", "", "New card"] },
  output: { kind: "output", payload: { title: "Results", source: "", ui: "**42** pass", updatedAt: 1 }, reads: ["Results", "42 pass"], buttons: [] },
  note: { kind: "note", payload: { text: "Call them back" }, reads: ["Note", "Call them back"], buttons: ["", "Call them back"] },
  file: { kind: "file", payload: { path: "src/a.ts" }, reads: ["a.ts"], buttons: [] },
  browser: { kind: "browser", payload: { chatId: "t", title: "Docs" }, reads: ["Docs", "on the PC"], buttons: [] },
};

it.each(Object.entries(RECORDS))("shows a %s whose record comes after its place on the canvas, with nothing to press in vain", async (id, { kind, payload, reads, buttons }) => {
  await act(async () =>
    root.render(
      <TooltipProvider>
        <NodeCard nodeId={id} kind={kind} />
      </TooltipProvider>,
    ),
  );
  await act(async () => {
    nodesStore.setState({ nodes: { [id]: { workspaceId: "c", kind, payload } as unknown as NodeRecord } });
    if (id === "chat") mirrorStore.setState({ chats: { chat: { said: [{ who: "agent", text: "the last words" }] } } });
  });
  for (const words of reads) expect(box.textContent).toContain(words);
  expect([...box.querySelectorAll("button, input, textarea")].map((one) => one.textContent)).toEqual(buttons);
  // And goes again with its project.
  await act(async () => nodesStore.setState({ nodes: {} }));
  expect(crashed).not.toHaveBeenCalled();
});

it("opens an agent's chat in this browser", async () => {
  nodesStore.setState({ nodes: { chat: { workspaceId: "c", kind: "terminal", payload: chat } as unknown as NodeRecord } });
  await act(async () =>
    root.render(
      <TooltipProvider>
        <NodeCard nodeId="chat" kind="terminal" />
      </TooltipProvider>,
    ),
  );
  await act(async () => [...box.querySelectorAll("button")].find((one) => one.textContent === "Open chat")!.click());
  expect(routeStore.getState()).toMatchObject({ page: "chats", threadId: "t1", canvasId: "c" });
});

it("says why a chat's last turn failed, once", async () => {
  nodesStore.setState({ nodes: { chat: { workspaceId: "c", kind: "terminal", payload: chat } as unknown as NodeRecord } });
  agentActivityStore.setState({ activities: { chat: { activity: "idle", since: 1, failed: "The model is not there" } } });
  mirrorStore.setState({ chats: { chat: { said: [{ who: "person", text: "Hello" }] } } });
  await act(async () =>
    root.render(
      <TooltipProvider>
        <NodeCard nodeId="chat" kind="terminal" />
      </TooltipProvider>,
    ),
  );
  expect(box.textContent).toContain("The model is not there");
  await act(async () => mirrorStore.setState({ chats: { chat: { said: [{ who: "agent", text: "API Error: The model is not there" }] } } }));
  expect(box.textContent!.split("The model is not there")).toHaveLength(2);
});

it("hands the canvas the wheel over what a board's cards take the pointer for, and keeps what a column scrolls with", async () => {
  const canvas = document.createElement("canvas");
  canvas.className = "interactive";
  const excalidraw = document.body.appendChild(document.createElement("div"));
  excalidraw.className = "excalidraw";
  excalidraw.append(canvas);
  const heard: number[] = [];
  canvas.addEventListener("wheel", (event) => heard.push(event.deltaY));
  const card = { id: "x", title: "First", notes: "", priority: "none" };
  nodesStore.setState({ nodes: { b: { workspaceId: "c", kind: "kanban", payload: { title: "Plan", columns: [{ id: "todo", title: "To do", cardIds: ["x"] }], cards: { x: card } } } as unknown as NodeRecord } });
  await act(async () =>
    root.render(
      <TooltipProvider>
        <NodeCard nodeId="b" kind="kanban" />
      </TooltipProvider>,
    ),
  );
  const over = box.querySelector<HTMLElement>("[data-card-id]")!;
  const wheel = (deltaY: number, ctrlKey = false) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    // happy-dom's has no keys.
    Object.defineProperty(event, "ctrlKey", { value: ctrlKey });
    over.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(wheel(40)).toBe(true);
  expect(wheel(-30, true)).toBe(true);
  expect(heard).toEqual([40, -30]);
  // A column with more to show scrolls; Ctrl still zooms the canvas.
  Object.defineProperty(over.closest(".overflow-auto"), "scrollHeight", { value: 900 });
  expect(wheel(50)).toBe(false);
  wheel(-10, true);
  expect(heard).toEqual([40, -30, -10]);
  excalidraw.remove();
});

describe("an agent that asks", () => {
  const asked = vi.fn(async () => true);
  const show = async (asks: object) => {
    actWith({ do: asked } as unknown as Actor);
    nodesStore.setState({ nodes: { chat: { workspaceId: "c", kind: "terminal", payload: chat } as unknown as NodeRecord } });
    mirrorStore.setState({ chats: { chat: { said: [], asks: { approvals: [], questions: [], secrets: 0, ...asks } } } });
    await act(async () =>
      root.render(
        <TooltipProvider>
          <NodeCard nodeId="chat" kind="terminal" />
        </TooltipProvider>,
      ),
    );
  };
  const labels = () => [...box.querySelectorAll("button")].map((one) => one.textContent);
  afterEach(() => {
    actWith(null);
    asked.mockClear();
  });

  it("is answered on its card, on the thread that asks", async () => {
    await show({ approvals: [{ id: "r", threadId: "t2", kind: "command", text: "npm test", cut: false, hidden: [] }] });
    await act(async () => [...box.querySelectorAll("button")].find((one) => one.textContent === "Allow")!.click());
    expect(asked).toHaveBeenCalledWith("approve", { nodeId: "chat", threadId: "t2", requestId: "r", decision: "accept" });
  });

  it("before a delete is answered on the PC: no button, and no message that would take its place", async () => {
    await show({ approvals: [{ id: "g", threadId: "t1", kind: "command", text: "rm -rf ../other", guarded: true, cut: false, hidden: [] }] });
    expect(box.textContent).toContain("that is answered on the PC");
    expect(labels()).toEqual(["", "Open chat"]);
    expect(box.querySelector("textarea")).toBeNull();
  });
});
