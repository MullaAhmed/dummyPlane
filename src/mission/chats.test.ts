// @vitest-environment happy-dom
/**
 * Missions as chats (step 6 of "every agent is a chat"): a mission's new Claude agents and its Manager are chats, and a
 * mission whose members are old terminals keeps the terminal's path, member by member. `./launch.test.ts` and
 * `./queue.test.ts` hold the terminal path alone; this suite the chats, and a team of both.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shellStore } from "@/engine/roster";
import { mockIPC } from "@tauri-apps/api/mocks";
import { accountsStore } from "@/accounts/store";
import { canvasStore } from "@/canvas/canvasStore";
import { pauseAgents } from "@/agents/broadcast";
import { addTerminal, removeNodes } from "@/agents/terminals";
import { closeChat, openChat, restartChat, stopChat } from "@/engine/chatSession";
import { resumeQueue } from "@/engine/chatCommands";
import { chatStore } from "@/engine/chatStore";
import { emptyChat } from "@/engine/reducer";
import { chatLine } from "@/engine/together/lines";
import { missionAddAgent, missionPrepare, type Worktree } from "@/ipc/mission";
import { ptySendText } from "@/ipc/pty";
import { freshText, relaunchTerminal, stopTerminal } from "@/nodes/terminal/registry";
import type { EngineChat, TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { planMark } from "@/follower/actWire";
import { goAhead } from "@/leader/acts/fleets";
import { asMissionChat, missionMode } from "./chats";
import { notify } from "./events";
import { assign, closeTerminals, endMission, launchMission, reassignTask, restartIn, takeUp, wakeFor } from "./launch";
import { managerChat } from "./manager";
import type { Member, Mission } from "./mission";
import { whenReady } from "./ready";
import { installRedelivery } from "./redeliver";
import { installMissionRestore } from "./restore";
import { needsLogin } from "./stalls";
import { missionOf, updateMember } from "./store";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/mission", () => ({
  missionPrepare: vi.fn(),
  missionAddAgent: vi.fn(),
  missionMerge: vi.fn(),
  missionProbe: vi.fn(() => Promise.reject(new Error("no probe"))),
  missionCleanup: vi.fn(),
  missionDiscard: vi.fn(() => Promise.resolve({ removed: [], kept: [] })),
  missionRemoveAgent: vi.fn(() => Promise.resolve({ removed: [], kept: [] })),
}));
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), takenOver: vi.fn(() => false) }));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn() }));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/nodes/terminal/registry", () => ({
  relaunchTerminal: vi.fn(() => Promise.resolve()),
  stopTerminal: vi.fn(),
  quietFor: vi.fn(() => 0),
  typedAgo: vi.fn(() => Infinity),
  freshText: vi.fn(() => ""),
  markForAutostart: vi.fn(),
  isLiveInRust: vi.fn(() => false),
  xtermOf: vi.fn(),
}));
vi.mock("@/engine/chatSession", () => ({
  openChat: vi.fn(),
  closeChat: vi.fn(),
  stopChat: vi.fn(() => Promise.resolve()),
  restartChat: vi.fn(() => Promise.resolve(true)),
  sendChatLine: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/engine/chatCommands", () => ({ resumeQueue: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/engine/together/lines", () => ({ chatLine: vi.fn(() => Promise.resolve()), lineIds: () => ({ messageId: "m", commandId: "c" }) }));
vi.mock("@/engine/launchChat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/engine/launchChat")>()),
  accountsKnown: vi.fn(() => Promise.resolve()),
  launchModel: vi.fn(() => Promise.resolve("claude-sonnet-5-6")),
}));
// A browser's go-ahead finds the Fleet by its node: every project is read for it in the app.
vi.mock("@/leader/acts/agent", () => ({ agentAt: (id: string) => Promise.resolve({ name: "Chef", record: nodesStore.getState().nodes[id] }) }));
vi.mock("@/agents/groups", () => ({ launchGroup: vi.fn(), closeGroup: vi.fn(), closeStoredGroup: vi.fn(), showGroups: vi.fn() }));
vi.mock("@/fleet/fleets", () => ({ linkFleet: vi.fn() }));
vi.mock("@/agents/terminals", () => ({ addTerminal: vi.fn(), removeNodes: vi.fn(), removeFromStoredScene: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/canvas/arrive", () => ({ showNode: vi.fn() }));
vi.mock("@/canvas/typing", () => ({ userIsTyping: vi.fn(() => false) }));
vi.mock("./ready", () => ({ whenReady: vi.fn(() => Promise.resolve(true)) }));
vi.mock("./events", () => ({ notify: vi.fn() }));
vi.mock("./store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store")>()),
  linkedTeamAgents: vi.fn(() => []),
}));
vi.mock("./manager", async (importOriginal) => {
  const original = await importOriginal<typeof import("./manager")>();
  const terminals = await import("@/agents/terminals");
  const store = await import("./store");
  return {
    ...original,
    setUpBoard: vi.fn(async (fleetId: string) => {
      store.setMission(fleetId, { board: "b1", manager: "m1", boardMade: true });
      return { boardId: "b1", boardMade: true, managerId: "m1", managerMade: true };
    }),
    addTeamMember: vi.fn((workspaceId: string, managerId: string, payload: TerminalPayload, task: string, arrival: never) =>
      terminals.addTerminal(workspaceId, { ...payload, spawnedBy: managerId, task }, { x: 0, y: 0 }, null, arrival),
    ),
    reflowTeam: vi.fn(),
    undoSetup: vi.fn(),
    removeManager: vi.fn(),
  };
});

const session: TerminalPayload = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code/example-project", shell: "default", command: "", sessionId: "s0", role: "orchestrator" };
const terminal = (name: string, extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ ...session, role: undefined, name, sessionId: `s-${name}`, ...extra });
const chat = (name: string, engine: Partial<EngineChat> = {}, extra: Partial<TerminalPayload> = {}): TerminalPayload =>
  asMissionChat(terminal(name, extra), engine.model ?? "claude-opus-5-6", engine.mode ?? "auto");
const tree = (slug: string): Worktree => ({ slug, branch: `dummyplane/${slug}`, path: `C:/code/example-project.worktrees/${slug}` });
const member = (nodeId: string, name: string, extra: Partial<Member> = {}): Member => ({
  nodeId, name, task: "Login", budgetMin: 20, linked: false, branch: `dummyplane/auth-${nodeId}`, worktree: `C:/w/${nodeId}`, sentAt: 1, ...extra,
});
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const payload = (id: string) => terminalOf(nodesStore.getState().nodes[id])!;

async function fleet(mission: Partial<Mission>, own: Partial<TerminalPayload> = {}) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session: { ...session, ...own }, mission: { state: "en_cours", maxAgents: 4, members: [], name: "Auth", project: "C:/code/example-project", slug: "auth", ...mission } as Mission },
  });
}

const node = (id: string, p: TerminalPayload) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: p });

let made = 0;
beforeEach(() => {
  modelRouterStore.setState({ on: false, levels: {} });
  subagentSettingsStore.setState({ stopFinished: false });
  mockIPC(() => undefined);
  vi.clearAllMocks();
  nodesStore.getState().forgetWorkspace("w1");
  nodesStore.setState({ nodes: {} });
  agentActivityStore.setState({ activities: {} });
  chatStore.setState({ chats: {} } as never);
  accountsStore.setState({ active: null });
  made = 0;
  // As the real one: the node exists with the payload it was given, a chat or a terminal.
  vi.mocked(addTerminal).mockImplementation(async (workspaceId, p) => {
    const id = `n${++made}`;
    await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: p });
    terminalStatusStore.getState().set(id, { state: "running" });
    return id;
  });
  vi.mocked(missionPrepare).mockResolvedValue(tree("auth"));
  vi.mocked(missionAddAgent).mockImplementation(async (_project, mission, agent) => tree(`${mission}-${agent.toLowerCase()}`));
  for (const id of ["chef", "m1", "old", "new"]) terminalStatusStore.getState().set(id, { state: "running" });
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => [] } as never, frames: [], links: {} });
});

describe("a mission's new Claude agent", () => {
  const plan = [{ title: "API", brief: "Build the API.", agent: "nouveau", budgetMin: 30 }];

  it.each([
    ["work", "auto"],
    ["edits", "edits"],
    ["ask", "asks"],
    [undefined, "auto"],
  ] as const)("is a chat at the go-ahead, the mission's permission %s as mode %s, kept for the kit's no-push rule", async (permission, mode) => {
    await fleet({ state: "plan", plan, ...(permission ? { permission } : {}) });
    await launchMission("chef");
    const p = vi.mocked(addTerminal).mock.calls[0][1];
    expect(p.engine).toMatchObject({ model: "claude-sonnet-5-6", mode });
    expect(p.permission).toBe(permission);
    expect(p).not.toHaveProperty("sessionId");
    expect(p).not.toHaveProperty("model");
    // Its sub-task is its first line, never typed into a PTY.
    await vi.waitFor(() => expect(chatLine).toHaveBeenCalledWith("n1", expect.stringContaining("API"), expect.anything()));
    expect(ptySendText).not.toHaveBeenCalled();
    expect(whenReady).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(missionNow().members[0].sentAt).toBeDefined());
  });

  it.each([
    ["claude", "edits"],
    ["claude", undefined],
    ["codex", "edits"],
    ["codex", undefined],
  ] as const)("has the same rights when the go-ahead comes from a browser: %s, the mission's permission %s", async (agent, permission) => {
    const rightsAfter = async (go: () => Promise<void>) => {
      nodesStore.setState({ nodes: {} });
      await fleet({ state: "plan", plan, ...(permission ? { permission } : {}) }, { agent });
      vi.mocked(addTerminal).mockClear();
      await go();
      return vi.mocked(addTerminal).mock.calls.map(([, p]) => ({ agent: p.agent, permission: p.permission, underChat: p.underChat, mode: p.engine?.mode, cwd: p.cwd }));
    };
    const onPc = await rightsAfter(() => launchMission("chef"));
    const asking = { browser: { id: "d1", name: "Chrome" }, id: "a", about: () => undefined, from: { name: "Chrome", stays: () => Promise.resolve(true) } };
    const fromBrowser = await rightsAfter(() => goAhead({ nodeId: "chef", plan: planMark(missionNow()) }, asking));
    expect(onPc).toHaveLength(1);
    expect(fromBrowser).toEqual(onPc);
  });

  it("stays a terminal on another CLI", async () => {
    await fleet({ state: "plan", plan }, { agent: "codex" });
    await launchMission("chef");
    expect(vi.mocked(addTerminal).mock.calls[0][1].engine).toBeUndefined();
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("n1", expect.stringContaining("API")));
    expect(chatLine).not.toHaveBeenCalled();
  });
});

describe("assign", () => {
  it("sends a chat's sub-task as a line, then marks it sent", async () => {
    await fleet({ members: [member("new", "Aquaman", { sentAt: undefined })] });
    await node("new", chat("Aquaman"));
    await assign("chef", missionNow().members[0], "Do the login.");
    expect(chatLine).toHaveBeenCalledWith("new", "Do the login.", expect.anything());
    expect(missionNow().members[0]).toMatchObject({ sentAt: expect.any(Number) });
    expect(missionNow().members[0].brief).toBeUndefined();
  });

  it("keeps a chat's sub-task when it did not reach the engine, and its runner hears why", async () => {
    await fleet({ manager: "m1", members: [member("new", "Aquaman", { sentAt: undefined })] });
    await node("new", chat("Aquaman"));
    vi.mocked(chatLine).mockRejectedValueOnce(new Error("engine gone"));
    await assign("chef", missionNow().members[0], "Do the login.");
    expect(notify).toHaveBeenCalledWith("m1", expect.stringContaining("did not get its task"));
    expect(missionNow().members[0]).toMatchObject({ brief: "Do the login." });
    expect(missionNow().members[0].sentAt).toBeUndefined();
  });

  it("is sent again to a chat with its sub-task unsent once it can talk (redelivery)", async () => {
    terminalStatusStore.getState().remove("new");
    await fleet({ members: [member("new", "Aquaman", { sentAt: undefined, brief: "Do the login." })] });
    await node("new", chat("Aquaman"));
    const stop = installRedelivery();
    try {
      terminalStatusStore.getState().set("new", { state: "running" });
      await vi.waitFor(() => expect(chatLine).toHaveBeenCalledWith("new", "Do the login.", expect.anything()));
    } finally {
      stop();
    }
  });
});

describe("a team of an old terminal and a new chat (a mission running before the update)", () => {
  const done = { summary: "Login done", status: "termine" as const, at: 60_000 };

  async function mixed() {
    await fleet({
      manager: "m1",
      plan: [{ title: "Login", brief: "Login.", agent: "Batman", budgetMin: 20 }, { title: "API", brief: "API.", agent: "Aquaman", budgetMin: 20 }],
      members: [member("old", "Batman", { task: "Login" }), member("new", "Aquaman", { task: "API", report: done, merged: true })],
    });
    await node("old", terminal("Batman"));
    await node("new", chat("Aquaman"));
  }

  it("types into the terminal after its prompt, and sends the chat a line", async () => {
    await mixed();
    // Both wait for their sub-task, as at a go-ahead.
    updateMember("chef", "old", { sentAt: undefined });
    updateMember("chef", "new", { sentAt: undefined, report: undefined });
    await assign("chef", missionNow().members[0], "Terminal task.");
    expect(whenReady).toHaveBeenCalledTimes(1);
    expect(ptySendText).toHaveBeenCalledWith("old", "Terminal task.");
    expect(chatLine).not.toHaveBeenCalled();
    vi.mocked(whenReady).mockClear();
    vi.mocked(ptySendText).mockClear();
    await assign("chef", missionNow().members[1], "Chat task.");
    expect(whenReady).not.toHaveBeenCalled();
    expect(ptySendText).not.toHaveBeenCalled();
    expect(chatLine).toHaveBeenCalledWith("new", "Chat task.", expect.anything());
  });

  it("hands a terminal's sub-task to the chat: the terminal is paused and told by its PTY, the chat gets it as a line", async () => {
    await mixed();
    expect(await reassignTask("chef", "old", "Aquaman")).toEqual({ name: "Aquaman" });
    expect(pauseAgents).toHaveBeenCalledWith(["old"], "app");
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("old", expect.stringContaining("goes to Aquaman")));
    await vi.waitFor(() => expect(chatLine).toHaveBeenCalledWith("new", expect.stringContaining("Login"), expect.anything()));
    expect(ptySendText).not.toHaveBeenCalledWith("new", expect.anything());
  });

  it("hands a working chat's sub-task to the terminal: the chat is stopped in the engine, told, and its queue goes on", async () => {
    await fleet({
      manager: "m1",
      plan: [{ title: "Login", brief: "Login.", agent: "Aquaman", budgetMin: 20 }],
      members: [member("new", "Aquaman", { task: "Login" }), member("old", "Batman", { task: "Done before", report: done, merged: true })],
    });
    await node("old", terminal("Batman"));
    await node("new", chat("Aquaman"));
    agentActivityStore.setState({ activities: { new: { nodeId: "new", activity: "working", since: 1 } as never } });
    expect(await reassignTask("chef", "new", "Batman")).toEqual({ name: "Batman" });
    expect(pauseAgents).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(resumeQueue).toHaveBeenCalledWith("new"));
    expect(stopChat).toHaveBeenCalledWith("new", "app");
    expect(chatLine).toHaveBeenCalledWith("new", expect.stringContaining("goes to Batman"), expect.anything());
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("old", expect.stringContaining("Login")));
  });

  it("tells an idle chat only: nothing to stop, no queue to resume", async () => {
    await fleet({
      manager: "m1",
      plan: [{ title: "Login", brief: "Login.", agent: "Aquaman", budgetMin: 20 }],
      members: [member("new", "Aquaman", { task: "Login" }), member("old", "Batman", { task: "Done before", report: done, merged: true })],
    });
    await node("old", terminal("Batman"));
    await node("new", chat("Aquaman"));
    await reassignTask("chef", "new", "Batman");
    await vi.waitFor(() => expect(chatLine).toHaveBeenCalledWith("new", expect.stringContaining("goes to Batman"), expect.anything()));
    expect(stopChat).not.toHaveBeenCalled();
    expect(resumeQueue).not.toHaveBeenCalled();
  });

  it("closes both: the terminal stopped and waited for, the chat's agent ended in the engine", async () => {
    await mixed();
    vi.mocked(stopTerminal).mockImplementation((id) => terminalStatusStore.getState().set(id, { state: "exited", code: 0 }));
    await closeTerminals("chef", ["old", "new"]);
    expect(stopTerminal).toHaveBeenCalledWith("old");
    expect(stopTerminal).not.toHaveBeenCalledWith("new");
    expect(restartChat).toHaveBeenCalledWith("new");
    expect(removeNodes).toHaveBeenCalledWith(["old", "new"]);
  });
});

describe("a linked chat", () => {
  it("moves to the mission's worktree in a new conversation, never a second process", async () => {
    await node("new", chat("Aquaman", { mode: "asks" }));
    const before = payload("new").engine!.threadId;
    await restartIn("new", "C:/w/aquaman", undefined, "work", ["D:/scratch"]);
    expect(closeChat).toHaveBeenCalledWith("new");
    expect(relaunchTerminal).not.toHaveBeenCalled();
    const after = payload("new");
    expect(after).toMatchObject({ cwd: "C:/w/aquaman", permission: "work", addDirs: ["D:/scratch"], engine: { model: "claude-opus-5-6", mode: "auto" } });
    expect(after.engine!.threadId).not.toBe(before);
    expect(after.engine!.launched).toBeUndefined();
    expect(openChat).toHaveBeenCalledWith("new", after);
  });

  it("keeps its own mode under a mission with no permission, and takes the router's model", async () => {
    await node("new", chat("Aquaman", { mode: "edits" }));
    await restartIn("new", "C:/w/aquaman", "claude-haiku-5-5");
    expect(payload("new").engine).toMatchObject({ model: "claude-haiku-5-5", mode: "edits" });
  });

  it("asks when its card names no mode, as the card says of it", async () => {
    const own = chat("Aquaman");
    delete own.engine!.mode;
    await node("new", own);
    await restartIn("new", "C:/w/aquaman");
    expect(payload("new").engine).toMatchObject({ mode: "asks" });
  });

  it("goes on in the mode its thread has, not the one its card still says", async () => {
    const card = chat("Aquaman", { mode: "auto" });
    card.engine!.launched = true;
    await node("new", card);
    const { threadId } = payload("new").engine!;
    shellStore.setState({ shell: { ...shellStore.getState().shell, records: { [threadId]: { runtimeMode: "approval-required", interactionMode: "plan" } } } });
    await restartIn("new", "C:/w/aquaman");
    expect(payload("new").engine).toMatchObject({ mode: "plan" });
  });

  it("goes back to its own model and mode at the mission's end", async () => {
    await fleet({ permission: "work", members: [member("new", "Aquaman", { linked: true, ownChat: { model: "claude-opus-5-6", mode: "asks" } })] });
    await node("new", { ...chat("Aquaman", { model: "claude-haiku-5-5", mode: "auto" }), permission: "work" });
    endMission("chef", "Done.");
    await vi.waitFor(() => expect(openChat).toHaveBeenCalled());
    expect(payload("new")).toMatchObject({ cwd: "C:/code/example-project", engine: { model: "claude-opus-5-6", mode: "asks" } });
    expect(payload("new").permission).toBeUndefined();
  });

  it("a linked terminal still restarts its process", async () => {
    await node("old", terminal("Batman"));
    await restartIn("old", "C:/w/batman", "claude-haiku-5-5", "work");
    expect(relaunchTerminal).toHaveBeenCalledWith("old", expect.objectContaining({ cwd: "C:/w/batman", permission: "work", model: "claude-haiku-5-5" }), "new");
    expect(closeChat).not.toHaveBeenCalled();
  });
});

describe("a chat that takes up another task", () => {
  const done = { summary: "Done", status: "termine" as const, at: 1 };
  const task = { title: "Next", brief: "Next.", agent: "Aquaman", budgetMin: 10 };

  it("is never asleep, running or not: the engine resumes its agent at its next line", async () => {
    await node("new", chat("Aquaman"));
    terminalStatusStore.getState().remove("new");
    expect(takeUp(member("new", "Aquaman", { report: done }), task)).toMatchObject({ asleep: false, to: { task: "Next" } });
    await expect(wakeFor("new")).resolves.toBeUndefined();
  });

  it("cannot once closed", async () => {
    await node("new", chat("Aquaman"));
    nodesStore.getState().close("new");
    expect(takeUp(member("new", "Aquaman", { report: done }), task)).toBeNull();
  });
});

describe("the Manager", () => {
  const mission = { state: "plan", members: [], maxAgents: 2, name: "Auth", permission: "work" } as unknown as Mission;

  it("is a chat with a Manager's role, its Fleet and the night's permission, on the Fleet's model", async () => {
    await fleet({ state: "plan" }, { model: "claude-opus-5-6", effort: "high" });
    const p = (await managerChat("chef", mission, "claude", "Manager"))!;
    expect(p).toMatchObject({ role: "manager", fleet: "chef", permission: "work", engine: { model: "claude-opus-5-6", mode: "auto", effort: "high" } });
    expect(p).not.toHaveProperty("sessionId");
    expect(p).not.toHaveProperty("model");
  });

  it("takes the person's model when the Fleet runs another CLI's, stays a terminal on another CLI, and is a chat of the Fleet's account", async () => {
    await fleet({ state: "plan" }, { agent: "codex", model: "gpt-x" });
    expect((await managerChat("chef", mission, "claude", "Manager"))!.engine).toMatchObject({ model: "claude-sonnet-5-6" });
    expect((await managerChat("chef", mission, "codex", "Manager"))!.engine).toBeUndefined();
    nodesStore.setState({ nodes: {} });
    await fleet({ state: "plan" }, { accountId: "work" });
    expect(await managerChat("chef", mission, "claude", "Manager")).toMatchObject({ accountId: "work", engine: { model: "claude-sonnet-5-6" } });
  });

  it("modes follow the mission's permission", () => {
    expect([missionMode("ask"), missionMode("edits"), missionMode("work"), missionMode(undefined)]).toEqual(["asks", "edits", "auto", "auto"]);
  });
});

describe("a chat Manager kept with its mission", () => {
  it("keeps its thread, not the mode it waits to change to, for a re-open on that conversation; a terminal Manager its session", async () => {
    await fleet({ manager: "m1" });
    await node("m1", { ...chat("Manager"), role: "manager", fleet: "chef", engine: { threadId: "t-m", model: "claude-opus-5-6", mode: "auto", next: "asks", launched: true } });
    const stop = installMissionRestore([]);
    try {
      expect(missionNow().managerSession).toEqual({ nodeId: "m1", agent: "claude", name: "Manager", chat: { threadId: "t-m", model: "claude-opus-5-6", mode: "auto", launched: true } });
      nodesStore.getState().update("m1", { engine: undefined, sessionId: "s-m" });
      expect(missionNow().managerSession).toEqual({ nodeId: "m1", agent: "claude", name: "Manager", sessionId: "s-m" });
    } finally {
      stop();
    }
  });
});

describe("what the stall watch reads of a chat", () => {
  const seed = (status: string, errors: string[]) =>
    chatStore.setState({ chats: { new: { ...emptyChat, errors, runs: { r1: { id: "r1", ordinal: 1, status, begun: true, startedAt: "2026-12-22T10:00:00Z" } } } } } as never);

  it("reads a failed turn's errors for an expired login, not a screen", async () => {
    await node("new", chat("Aquaman"));
    seed("failed", ["authentication_error: please run /login"]);
    expect(needsLogin("new")).toBe(true);
    expect(freshText).not.toHaveBeenCalled();
  });

  it("forgets an error a later turn got past", async () => {
    await node("new", chat("Aquaman"));
    seed("completed", ["authentication_error: please run /login"]);
    expect(needsLogin("new")).toBe(false);
  });

  it("still reads a terminal's screen", async () => {
    await node("old", terminal("Batman"));
    vi.mocked(freshText).mockReturnValueOnce("Login expired · Please run /login");
    expect(needsLogin("old")).toBe(true);
  });
});
