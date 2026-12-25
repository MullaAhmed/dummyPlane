// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged, type AgentChange } from "@/agents/agentChanges";
import { markLaunching } from "@/agents/spawnFamily";
import { removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { stopChat } from "@/engine/chatSession";
import { NEW_MISSION, type Member } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import { disposeTerminal, stopTerminal } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { isRunning, terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { fleetTool, managerTool, managerTools } from "./fleetTools";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({
  relaunchTerminal: vi.fn(),
  // A stop ends the process: the close waits for it before the terminal leaves the canvas.
  stopTerminal: vi.fn(),
  disposeTerminal: vi.fn(),
  terminalText: vi.fn(),
  quietFor: vi.fn(() => 0),
  typedAgo: vi.fn(() => Infinity),
  freshText: vi.fn(() => ""),
  markForAutostart: vi.fn(),
  isLiveInRust: vi.fn(() => false),
  xtermOf: vi.fn(),
}));
// The Manager's close counts its removals; a stored scene's removal (a parent's close) is the real one, still counted.
vi.mock("@/agents/terminals", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/agents/terminals")>();
  return { ...real, removeNodes: vi.fn(), removeFromStoredScene: vi.fn(real.removeFromStoredScene) };
});
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), takenOver: vi.fn(() => false) }));

// What ends a chat's agent in the engine: it answers, and the chat's status stays what its link says.
vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), stopChat: vi.fn(() => Promise.resolve()), restartChat: vi.fn(() => Promise.resolve(true)) }));

const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const terminal = (name: string, extra: Record<string, unknown> = {}) => ({ title: name, name, agent: "claude" as const, cwd: `C:/w/${name.toLowerCase()}`, shell: "default" as const, command: "", ...extra });
const reported = { summary: "ok", status: "termine" as const, at: 2 };
const member = (nodeId: string, name: string, extra: Partial<Member> = {}): Member => ({
  nodeId, name, task: name, budgetMin: 10, linked: false, branch: `dummyplane/auth-${nodeId}`, worktree: `C:/w/${name.toLowerCase()}`, sentAt: 1, ...extra,
});
const team = [
  member("a1", "Batman", { report: reported }),
  member("a2", "Aquaman", { report: reported }),
  member("a3", "Flash", { report: reported }),
  member("a4", "Cyborg"),
  member("a5", "Raven"),
  member("a6", "Robin", { linked: true, report: reported }),
  member("a7", "Fresh", { report: reported }),
];
const stopped = () => vi.mocked(stopTerminal).mock.calls.map(([id]) => id);

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  vi.mocked(stopTerminal).mockImplementation((id: string) => terminalStatusStore.getState().set(id, { state: "stopped" }));
  workspacesStore.setState({ activeId: "w1" });
  agentActivityStore.setState({ activities: {}, under: {} });
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { role: "manager", fleet: "chef" }) });
  for (const m of team) await nodesStore.getState().create(m.nodeId, { workspaceId: "w1", kind: "terminal", payload: terminal(m.name, { spawnedBy: "boss" }) });
  // Batman's own sub-agent, done; Raven stopped before reporting.
  await nodesStore.getState().create("loki", { workspaceId: "w1", kind: "terminal", payload: terminal("Loki", { spawnedBy: "a1", cwd: "C:/w/batman" }) });
  for (const id of ["chef", "boss", "a1", "a2", "a3", "a4", "a6", "a7", "loki"]) terminalStatusStore.getState().set(id, { state: "running" });
  terminalStatusStore.getState().set("a5", { state: "stopped" });
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session: terminal("Chef", { role: "orchestrator" }), mission: { ...NEW_MISSION, state: "en_cours", name: "Auth", manager: "boss", project: "C:/code/proj", slug: "auth", worktree: "C:/w/auth", branch: "dummyplane/auth", members: team } },
  });
});

afterEach(() => {
  vi.mocked(stopTerminal).mockReset();
  markLaunching("a7", false);
});

describe("close_agent, the Manager's (#13)", () => {
  it("is the Manager's tool for its team, with the agent it closes; a Fleet's call is a parent's, and refuses a team agent", async () => {
    const tool = managerTools().find((spec) => spec.name === "close_agent");
    expect(tool?.inputSchema).toEqual({ type: "object", properties: { agent: { type: "string" } }, required: ["agent"] });
    expect(tool?.description).toContain("that has reported, or stopped");
    // fleetTool no longer knows it as the Manager's: the router sends a Fleet's call to its own sub-agents' close (A10.5).
    expect((await fleetTool("chef", "close_agent", { agent: "Batman" })).isError).toBe(true);
    const asked = (await answer({ callId: 1, nodeId: "chef", method: "tools/call", params: { name: "close_agent", arguments: { agent: "Batman" } } })) as { content: { text: string }[]; isError?: boolean };
    expect(asked.isError).toBe(true);
    expect(textOf(asked)).toContain("Batman is not a sub-agent of yours");
    expect(stopped()).toEqual([]);
  });

  it("closes an agent that reported, with its own sub-agents that are done, and keeps its record", async () => {
    const result = await managerTool("boss", "close_agent", { agent: "Batman" });
    expect(result.isError).not.toBe(true);
    expect(textOf(result)).toBe("Batman's terminal is closed, with 1 of its own sub-agents. Its report, card, branch and worktree stay: the mission's cleanup saves what it left uncommitted.");
    expect(stopped()).toEqual(["a1", "loki"]);
    // Off the canvas, the way the mission's own cleanups take a terminal off.
    expect([...vi.mocked(removeNodes).mock.calls, ...vi.mocked(removeFromStoredScene).mock.calls].length).toBe(1);
    expect(missionOf(nodesStore.getState().nodes.chef)?.members.find((m) => m.name === "Batman")).toMatchObject({ report: reported, branch: "dummyplane/auth-a1" });
  });

  it("closes an agent that stopped before reporting: nothing of it runs any more", async () => {
    expect(textOf(await managerTool("boss", "close_agent", { agent: "Raven" }))).toContain("Raven's terminal is closed.");
    expect(stopped()).toEqual(["a5"]);
  });

  it("never closes one at work, waiting on a dialog, still launching, not reported while it runs, or linked", async () => {
    agentActivityStore.getState().apply({ nodeId: "a2", activity: "working", since: 0 });
    agentActivityStore.getState().hold("a3", { activity: "waiting", since: 0, message: "Allow Bash?" });
    markLaunching("a7", true);
    const refusals: [string, string][] = [
      ["Aquaman", "Aquaman stays open: at work. Nothing was closed."],
      ["Flash", "Flash stays open: waiting on a dialog only the user answers. Nothing was closed."],
      ["Fresh", "Fresh stays open: still starting. Nothing was closed."],
      ["Cyborg", "Cyborg has not reported and is still running: let it report, or interrupt it and reassign its sub-task. Nothing was closed."],
      ["Robin", "Robin is a linked agent, the user's own: it goes back to their project at the mission's end. Nothing was closed."],
    ];
    for (const [agent, text] of refusals) {
      const result = await managerTool("boss", "close_agent", { agent });
      expect(result.isError, agent).toBe(true);
      expect(textOf(result)).toBe(text);
    }
    // Batman's sub-agent at work keeps Batman open: its report would be typed into it.
    agentActivityStore.getState().apply({ nodeId: "loki", activity: "working", since: 0 });
    expect(textOf(await managerTool("boss", "close_agent", { agent: "Batman" }))).toBe("Batman stays open: its own sub-agents are at work. Nothing was closed.");
    expect(stopped()).toEqual([]);
  });

  it("says a terminal the user closed already is gone, and leaves its closed sub-agents alone", async () => {
    try {
      nodesStore.getState().close("a5");
      expect(textOf(await managerTool("boss", "close_agent", { agent: "Raven" }))).toBe("Raven's terminal is gone already: nothing to close.");
      nodesStore.getState().close("loki");
      expect(textOf(await managerTool("boss", "close_agent", { agent: "Batman" }))).toContain("Batman's terminal is closed.");
      expect(stopped()).toEqual(["a1"]);
    } finally {
      // Back on the canvas for the next tests, which make them again.
      await nodesStore.getState().persist("a5");
      await nodesStore.getState().persist("loki");
    }
  });
});

describe("close_agent, a parent's own sub-agents (A10.5)", () => {
  type Result = { content: { text: string }[]; isError?: boolean };
  const call = (nodeId: string, name: string, args: Record<string, unknown> = {}) => answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<Result>;
  const lastChange = () => vi.mocked(agentChanged).mock.calls[vi.mocked(agentChanged).mock.calls.length - 1][0] as AgentChange;
  const element = (kind: NodeKind, id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
  // The canvas on screen (workspace w1): the removal writes through updateScene, as the canvas would.
  let scene: readonly ExcalidrawElement[] = [];
  const sceneApi = {
    getSceneElements: () => scene.filter((e) => !e.isDeleted),
    getSceneElementsIncludingDeleted: () => scene,
    updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements),
  };
  const live = (id: string) => scene.some((e) => e.id === id && !e.isDeleted);
  const done = { status: "done" as const, summary: "ok" };
  let x = 0;
  /** A sub-agent of `parent` on the canvas of w1, running and idle; `reported` gives it a report. */
  const sub = async (id: string, name: string, parent: string | undefined, extra: Record<string, unknown> = {}, reported = true) => {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: terminal(name, { ...(parent ? { spawnedBy: parent } : {}), ...(reported ? { lastReport: done } : {}), ...extra }) });
    scene = [...scene, element("terminal", id, (x += 1200))];
    terminalStatusStore.getState().set(id, { state: "running" });
    agentActivityStore.getState().apply({ nodeId: id, activity: "idle", since: 0 });
  };

  beforeEach(async () => {
    x = 0;
    scene = [element("terminal", "boss", 0), element("fleet", "chef", 1200)];
    canvasStore.setState({ api: sceneApi as never });
    vi.mocked(agentChanged).mockClear();
    await sub("pa", "Parent", undefined, {}, false);
    await sub("ka", "Kid", "pa");
    // Its own sub-agent, stopped: it goes with it.
    await sub("kb", "Grandkid", "ka");
    terminalStatusStore.getState().set("kb", { state: "stopped" });
    await sub("kc", "Busy", "pa", {}, false);
    agentActivityStore.getState().apply({ nodeId: "kc", activity: "working", since: 0 });
    await sub("kd", "Idle", "pa", {}, false);
    // Another top agent's, and its sub-agent: the user's agent is no parent's to close.
    await sub("pb", "Other", undefined, {}, false);
    await sub("ob", "Theirs", "pb");
    // A mission's team agent and a Manager, each a sub-agent of this parent in the records.
    await sub("mm", "Mate", "pa");
    nodesStore.getState().update("chef", { mission: { ...missionOf(nodesStore.getState().nodes.chef)!, members: [...team, member("mm", "Mate", { report: reported })] } });
    await sub("mgr", "Mgr", "pa", { role: "manager", fleet: "chef" });
    await sub("fk", "FleetKid", "chef");
  });

  afterEach(() => {
    canvasStore.setState({ api: null });
    forgetScene("w2");
    // Records outlive a test: the ones one made for itself close, so that the next one's "Yours" lists its own.
    nodesStore.getState().close("ke");
  });

  it("closes its reported sub-agent with the sub-agent's own, tells the user once, and the Undo brings them back stopped", async () => {
    const result = await call("pa", "close_agent", { agent: "Kid" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("Kid's terminal is closed, with 1 of its own sub-agent.");
    expect(textOf(result)).toContain("back with Undo, stopped: a process cannot come back, so the user resumes them");
    expect(stopped()).toEqual(["ka", "kb"]);
    expect([live("ka"), live("kb"), live("pa"), live("kc")]).toEqual([false, false, true, true]);
    expect(nodesStore.getState().isClosed("ka")).toBe(true);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(lastChange()).toMatchObject({ agentId: "pa", workspaceId: "w1", text: { who: "Parent", what: "Kid", did: "closed it and 1 sub-agent" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect([live("ka"), live("kb")]).toEqual([true, true]);
    expect(nodesStore.getState().isClosed("ka")).toBe(false);
    // Back stopped: no process came back with them.
    expect([isRunning("ka"), isRunning("kb")]).toEqual([false, false]);
    expect(stopped()).toEqual(["ka", "kb"]);
  });

  it("finds the sub-agent by its id too, and a sub-agent of its own sub-agent (a deeper one) by name", async () => {
    expect(textOf(await call("pa", "close_agent", { agent: "kb" }))).toContain("Grandkid's terminal is closed.");
    expect(live("kb")).toBe(false);
    expect(live("ka")).toBe(true);
  });

  it("leaves a sub-agent of its that is not done open, and says so", async () => {
    await sub("ke", "Resting", "ka", {}, false);
    const result = await call("pa", "close_agent", { agent: "Kid" });
    expect(textOf(result)).toContain("Kid's terminal is closed, with 1 of its own sub-agent.");
    expect(textOf(result)).toContain("Still open, as they are not done: Resting.");
    expect([live("ka"), live("kb"), live("ke")]).toEqual([false, false, true]);
    expect(stopped()).toEqual(["ka", "kb"]);
  });

  it("closes a sub-agent that stopped before reporting: nothing of it runs any more", async () => {
    terminalStatusStore.getState().set("kd", { state: "stopped" });
    expect(textOf(await call("pa", "close_agent", { agent: "Idle" }))).toContain("Idle's terminal is closed.");
    expect(live("kd")).toBe(false);
    expect(lastChange().text).toEqual({ who: "Parent", what: "Idle", did: "closed it" });
  });

  it("refuses one at work, one resting with no report, and one whose own sub-agents work, closing and stopping nothing", async () => {
    // Its own sub-agent at work again: new work cleared its report.
    nodesStore.getState().update("kb", { lastReport: undefined });
    agentActivityStore.getState().apply({ nodeId: "kb", activity: "working", since: 0 });
    terminalStatusStore.getState().set("kb", { state: "running" });
    const refusals: [string, string][] = [
      ["Busy", "Busy stays open: at work. Nothing was closed."],
      ["Idle", "Idle has not reported and has not stopped: let it report (its report reaches you as a line), then close it. Nothing was closed."],
      ["Kid", "Kid stays open: its own sub-agents are at work. Nothing was closed."],
    ];
    for (const [agent, text] of refusals) {
      const result = await call("pa", "close_agent", { agent });
      expect(result.isError, agent).toBe(true);
      expect(textOf(result), agent).toBe(text);
    }
    expect(stopped()).toEqual([]);
    expect(scene.every((e) => !e.isDeleted)).toBe(true);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("refuses a sibling's sub-agent, the user's agents, a Fleet, a Manager and a mission's team agent", async () => {
    const refusals: [string, string][] = [
      ["Theirs", "Theirs is not a sub-agent of yours"],
      ["Other", "Other is not a sub-agent of yours"],
      ["Chef", "Chef is not a sub-agent of yours"],
      ["Parent", "Parent is not a sub-agent of yours"],
      ["Mgr", "Mgr is a mission's Manager: its Fleet's mission closes it. Nothing was closed."],
      ["Mate", "Mate is a mission's team agent: its Manager closes it. Nothing was closed."],
      ["Batman", "Batman is not a sub-agent of yours"],
    ];
    for (const [agent, text] of refusals) {
      const result = await call("pa", "close_agent", { agent });
      expect(result.isError, agent).toBe(true);
      expect(textOf(result), agent).toContain(text);
    }
    // A Fleet, a Manager and the user's agents are named in the refusal for what they are.
    expect(textOf(await call("pa", "close_agent", { agent: "Chef" }))).toContain("Never the user's agents, a Fleet, a Manager or a mission's team agent.");
    expect(textOf(await call("pa", "close_agent", {}))).toContain("Which sub-agent (agent)? Yours: Kid, Grandkid, Busy, Idle, Mate, Mgr.");
    expect(stopped()).toEqual([]);
    expect(scene.every((e) => !e.isDeleted)).toBe(true);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("says a sub-agent the user closed already is gone, and stops nothing", async () => {
    nodesStore.getState().close("ka");
    scene = scene.map((e) => (e.id === "ka" ? { ...e, isDeleted: true } : e));
    expect(textOf(await call("pa", "close_agent", { agent: "Kid" }))).toBe("Kid's terminal is gone already: nothing to close.");
    // Gone from the canvas while its row stands (a stale record): the same.
    scene = scene.map((e) => (e.id === "kd" ? { ...e, isDeleted: true } : e));
    terminalStatusStore.getState().set("kd", { state: "stopped" });
    expect(textOf(await call("pa", "close_agent", { agent: "Idle" }))).toBe("Idle's terminal is gone already: nothing to close.");
    expect(stopped()).toEqual([]);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("stops nothing when the caller is off the canvas, or its canvas is not loaded", async () => {
    canvasStore.setState({ api: null });
    expect(textOf(await call("pa", "close_agent", { agent: "Kid" }))).toBe("Your workspace's canvas is not loaded: open it in dummyPlane, then try again.");
    canvasStore.setState({ api: sceneApi as never });
    scene = scene.filter((e) => e.id !== "pa");
    expect(textOf(await call("pa", "close_agent", { agent: "Kid" }))).toBe("You are no longer on the canvas: nothing to reach.");
    expect(stopped()).toEqual([]);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("closes a chat at once: the engine ends its agent, there is no process of its own to wait for", async () => {
    nodesStore.getState().update("ka", { engine: { threadId: "thread-ka", model: "claude-sonnet-5-6" } });
    // As a linked chat reads, and still does once its agent ended.
    terminalStatusStore.getState().set("ka", { state: "running" });
    const result = await call("pa", "close_agent", { agent: "Kid" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("Kid's terminal is closed");
    expect(stopChat).toHaveBeenCalledWith("ka", "app");
    expect(stopped()).not.toContain("ka");
    expect(live("ka")).toBe(false);
  });

  it("keeps a sub-agent open that its process does not stop in time, and closes nothing", async () => {
    vi.mocked(stopTerminal).mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      const pending = call("pa", "close_agent", { agent: "Kid" });
      await vi.advanceTimersByTimeAsync(6000);
      const result = await pending;
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe("Kid did not stop in time: nothing was closed. It is stopping; call close_agent again in a moment.");
    } finally {
      vi.useRealTimers();
    }
    expect([live("ka"), live("kb")]).toEqual([true, true]);
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("is a Fleet's too, for the sub-agents it opened; the Manager's own stays its team's", async () => {
    const result = await call("chef", "close_agent", { agent: "FleetKid" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("FleetKid's terminal is closed.");
    expect(lastChange()).toMatchObject({ agentId: "chef", text: { who: "Chef", what: "FleetKid", did: "closed it" } });
    expect(live("fk")).toBe(false);
    // The Manager closes its team through its own tool, whose refusals and answers are its own.
    expect(textOf(await call("boss", "close_agent", { agent: "Batman" }))).toContain("Batman's terminal is closed");
    expect(textOf(await call("boss", "close_agent", { agent: "FleetKid" }))).toContain('"FleetKid" is not an agent of the mission');
  });

  it("is listed once for an agent, a Fleet and a Manager, each with its own words", async () => {
    const described = async (id: string) => {
      const list = (await answer({ callId: 1, nodeId: id, method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { required?: string[] } }[] };
      return list.tools.filter((tool) => tool.name === "close_agent");
    };
    for (const id of ["pa", "chef", "boss"]) expect(await described(id), id).toHaveLength(1);
    const [own] = await described("pa");
    expect(own.inputSchema.required).toEqual(["agent"]);
    expect(own.description).toContain("your own sub-agents");
    expect(own.description).toContain("never the user's own agents, a Fleet, a Manager or a mission's team agent");
    expect((await described("chef"))[0].description).toBe(own.description);
    expect((await described("boss"))[0].description).toContain("that has reported, or stopped");
  });

  it("closes, and the Undo brings back, a sub-agent on a canvas that is not on screen", async () => {
    const reportedSub = { ...terminal("Kid2", { spawnedBy: "qa", lastReport: done }) };
    await nodesStore.getState().create("qa", { workspaceId: "w2", kind: "terminal", payload: terminal("Parent2") });
    await nodesStore.getState().create("qk", { workspaceId: "w2", kind: "terminal", payload: reportedSub });
    rememberScene("w2", [element("terminal", "qa", 0), element("terminal", "qk", 1200)], {} as never, {}, []);
    for (const id of ["qa", "qk"]) {
      terminalStatusStore.getState().set(id, { state: "running" });
      agentActivityStore.getState().apply({ nodeId: id, activity: "idle", since: 0 });
    }
    const result = await call("qa", "close_agent", { agent: "Kid2" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("Kid2's terminal is closed.");
    expect(cachedElements("w2")!.find((e) => e.id === "qk")!.isDeleted).toBe(true);
    // No canvas frees its terminal: the stored removal does.
    expect(removeFromStoredScene).toHaveBeenCalledWith("w2", new Set(["qk"]));
    expect(disposeTerminal).toHaveBeenCalledWith("qk");
    expect(lastChange()).toMatchObject({ agentId: "qa", workspaceId: "w2", text: { who: "Parent2", what: "Kid2", did: "closed it" } });
    expect(await lastChange().undo!()).toEqual({ done: true });
    expect(cachedElements("w2")!.find((e) => e.id === "qk")!.isDeleted).toBe(false);
    expect(nodesStore.getState().isClosed("qk")).toBe(false);
    expect(isRunning("qk")).toBe(false);
    // The shown canvas is untouched.
    expect(scene.every((e) => !e.isDeleted)).toBe(true);
  });

  it("says why the Undo cannot bring them back when the canvas is not loaded any more", async () => {
    await call("pa", "close_agent", { agent: "Kid" });
    const undo = lastChange().undo!;
    canvasStore.setState({ api: null });
    expect(await undo()).toEqual({ done: false, why: "The canvas is not loaded" });
    canvasStore.setState({ api: sceneApi as never });
    expect(live("ka")).toBe(false);
  });
});

describe("merge naming an agent fixing its own conflict (#12)", () => {
  it("is refused while that agent is at work on it: a merge now would undo its resolution", async () => {
    nodesStore.getState().update("chef", {
      mission: { ...missionOf(nodesStore.getState().nodes.chef)!, members: team.map((m) => (m.name === "Aquaman" ? { ...m, conflictAt: reported.at } : m)) },
    });
    agentActivityStore.getState().apply({ nodeId: "a2", activity: "working", since: 0 });
    const result = await managerTool("boss", "fusionner", { agent: "Aquaman" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Aquaman is at work: let it finish and report, or interrupt it first. Nothing was recorded.");
  });
});
