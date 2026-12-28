// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { proxyModelsStore } from "@/modelProxy/models";
import { nodesStore, terminalOf, updateSession } from "@/store/nodes";
import { pickedEarly } from "./chatSession";
import { shellStore } from "./roster";
import { emptyShell } from "./shell";
import { followThreadSelections } from "./threadSelection";

vi.mock("@excalidraw/excalidraw", () => ({}));

const PAYLOAD = { agent: "claude", cwd: "C:/a", engine: { threadId: "t1", model: "claude-opus-5-6", mode: "auto" } } as unknown as TerminalPayload;
const says = (model: string, effort?: string, more = {}) =>
  shellStore.setState({ shell: { ...emptyShell, records: { t1: { id: "t1", modelSelection: { instanceId: "i", model, ...(effort ? { options: [{ id: "effort", value: effort }] } : {}) }, ...more } } } });
const node = () => terminalOf(nodesStore.getState().nodes.n1)!.engine!;
let stop: () => void;

beforeEach(() => {
  shellStore.setState({ shell: emptyShell });
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
  stop = followThreadSelections();
});
afterEach(() => {
  stop();
  pickedEarly.clear();
});

it("takes up a model and a level picked in the Chat view's page", () => {
  says("claude-opus-5-6", "high");
  expect(node().effort).toBe("high");
  says("claude-sonnet-5-6", "max");
  expect(node()).toMatchObject({ model: "claude-sonnet-5-6", effort: "max" });
});

it("does not undo a pick made here with the thread as it stood", () => {
  says("claude-opus-5-6", "high");
  updateSession("n1", { engine: { ...node(), effort: "low" } });
  says("claude-opus-5-6", "high", { title: "Renamed" });
  expect(node().effort).toBe("low");
});

it("keeps a level the model was only held below, and drops one a model picked in the page came without", () => {
  proxyModelsStore.setState({ list: { state: "ready", names: ["gpt-6.1-sol"], levels: { "gpt-6.1-sol": ["low", "medium", "high"] } } });
  updateSession("n1", { engine: { ...node(), model: "gpt-6.1-sol", effort: "max" } });
  says("gpt-6.1-sol", "high");
  expect(node().effort).toBe("max");
  says("claude-sonnet-5-6");
  expect(node()).toMatchObject({ model: "claude-sonnet-5-6" });
  expect(node().effort).toBeUndefined();
  proxyModelsStore.setState({ list: { state: "unread" } });
});

it("leaves a pick the engine has not heard yet, and a level the thread does not name", () => {
  updateSession("n1", { engine: { ...node(), effort: "low" } });
  says("claude-opus-5-6");
  expect(node().effort).toBe("low");
  pickedEarly.add("n1");
  says("claude-opus-5-6", "max");
  expect(node().effort).toBe("low");
});
