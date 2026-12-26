// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import type { NodeKind } from "@/canvas/nodeElement";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setHost } from "@/host";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { followerHost } from "../host";
import { mirrorStore } from "../mirror";
import { routeStore } from "../route";
import { NodeCard } from "./NodeCard";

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
  terminal: { kind: "terminal", payload: { ...agent, lastReport: { status: "done", summary: "All **green**" } }, reads: ["Hulk", "All green", "Its terminal is on the PC"], buttons: [] },
  chat: { kind: "terminal", payload: chat, reads: ["Hulk", "Fix the sign-in", "the last words"], buttons: ["Open chat"] },
  fleet: { kind: "fleet", payload: { name: "Night team", session: chat, mission: { state: "en_cours", maxAgents: 2, task: "Rework the sign-in", members: [], queue: [{ title: "Docs", brief: "", budgetMin: 1 }] } }, reads: ["Night team", "Rework the sign-in", "1 task waits"], buttons: ["Open chat"] },
  board: { kind: "kanban", payload: { title: "Plan", columns: [{ id: "a", title: "To do", cardIds: ["x"] }], cards: { x: { id: "x", title: "Write it", notes: "soon", priority: "high", agent: "Hulk" } } }, reads: ["Plan", "To do", "Write it", "soon", "High", "Hulk"], buttons: [] },
  output: { kind: "output", payload: { title: "Results", source: "", ui: "**42** pass", updatedAt: 1 }, reads: ["Results", "42 pass"], buttons: [] },
  note: { kind: "note", payload: { text: "Call them back" }, reads: ["Note", "Call them back"], buttons: [] },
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
  await act(async () => box.querySelector("button")!.click());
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
