// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatStore } from "@/engine/chatStore";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { closingNeedsAsk } from "./closeAsk";
import { isAgentNode } from "./agentState";
import { requestClose } from "./terminals";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY", NEVER: "NEVER" },
  newElementWith: (e: object, updates: object) => ({ ...e, ...updates }),
}));
vi.mock("@/nodes/terminal/registry", () => ({ markForAutostart: vi.fn(), disposeTerminal: vi.fn() }));

const terminal = (payload: object): NodeRecord => ({ workspaceId: "w1", kind: "terminal", payload: { title: "T", name: "T", cwd: "C:/code", shell: "default", command: "", ...payload } }) as NodeRecord;

beforeEach(() => {
  nodesStore.setState({
    nodes: {
      claude: terminal({ agent: "claude", name: "Batman" }),
      install: terminal({ agent: "custom", name: "Installing Claude Code", oneShot: true }),
    },
  });
  for (const id of ["claude", "install"]) terminalStatusStore.getState().set(id, { state: "running" });
  agentActivityStore.setState({ activities: {}, under: {} });
  uiStore.setState({ closing: null });
});
afterEach(() => vi.clearAllMocks());

const activity = (nodeId: string, state: "working" | "idle") => agentActivityStore.getState().apply({ nodeId, activity: state, since: 1 } as never);

it("is not an agent: an install is a task, counted nowhere", () => {
  expect(isAgentNode(nodesStore.getState().nodes.install)).toBe(false);
  expect(isAgentNode(nodesStore.getState().nodes.claude)).toBe(true);
});

it("asks about a running agent, quiet or not", () => {
  expect(closingNeedsAsk("claude")).toBe(true);
  activity("claude", "idle");
  expect(closingNeedsAsk("claude")).toBe(true);
});

it("asks about a chat the engine cannot be reached for, and not about one that is gone", () => {
  nodesStore.setState({ nodes: { chat: terminal({ agent: "claude", engine: { threadId: "t1", model: "claude-sonnet-5-6" } }) } });
  // The engine is away: the card reads stopped.
  terminalStatusStore.getState().set("chat", { state: "exited", code: 0 });
  chatStore.getState().setLink("chat", { state: "error", message: "no engine" });
  expect(closingNeedsAsk("chat")).toBe(true);
  chatStore.getState().setLink("chat", { state: "gone" });
  expect(closingNeedsAsk("chat")).toBe(false);
});

it("closes a chat nobody used at once, and asks once anything was written, sent or launched in it", () => {
  const chat = (engine: object) => nodesStore.setState({ nodes: { chat: terminal({ agent: "claude", engine: { threadId: "t1", model: "claude-sonnet-5-6", ...engine } }) } });
  chat({});
  chatStore.getState().setLink("chat", { state: "ready" });
  expect(closingNeedsAsk("chat")).toBe(false);
  chatStore.getState().setDraft("chat", "half a thought");
  expect(closingNeedsAsk("chat")).toBe(true);
  chatStore.getState().setDraft("chat", "");
  chat({ launched: true });
  expect(closingNeedsAsk("chat")).toBe(true);
  chat({});
  chatStore.getState().setLink("chat", { state: "connecting" });
  expect(closingNeedsAsk("chat")).toBe(true);
});

it("asks about an install while it prints, and no more once it is quiet", () => {
  activity("install", "working");
  expect(closingNeedsAsk("install")).toBe(true);
  requestClose("install");
  expect(uiStore.getState().closing).toEqual({ agents: ["install"], remove: ["install"] });
  uiStore.setState({ closing: null });
  activity("install", "idle");
  expect(closingNeedsAsk("install")).toBe(false);
  requestClose("install");
  // Closed outright: no question was asked.
  expect(uiStore.getState().closing).toBeNull();
});

it("asks about nothing that does not run", () => {
  terminalStatusStore.getState().set("claude", { state: "stopped" });
  expect(closingNeedsAsk("claude")).toBe(false);
});
