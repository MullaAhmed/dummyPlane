// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { createNodeElement } from "@/canvas/nodeElement";
import { createGroupFrame } from "@/canvas/groups";
import { frameAround } from "@/agents/groupLayout";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { wireActivityStore } from "@/canvas/wireActivity";
import { wakeFinished, wakingUp } from "@/agents/finishedStop";
import { fullCap } from "@/agents/seats";
import { atWork, markLaunching, markReported, releaseWake, unmarkReported, WAKE_HOLD_MS } from "@/agents/spawnFamily";
import { spawnedTask } from "@/agents/taskSummary";
import { fleetLinks, isTalkWire, withAgentLink, withWire } from "@/agents/wires";
import { activeWork } from "@/mission/activeWork";
import { notify, sendCommand } from "@/mission/events";
import { terminalText } from "@/nodes/terminal/registry";
import { MAX_STORED_TASK, readTerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { agentChanged } from "@/agents/agentChanges";
import { elsewhereLinksStore } from "@/agents/elsewhere/links";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { answer } from "./router";
import { TOLD_WITHIN_MS } from "./linkTools";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "line 1\nline 2"), isLiveInRust: vi.fn(() => false) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn(), sendCommand: vi.fn() }));
// What the user is told of a change (`@/agents/agentChanges`): its own tests cover the toast.
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
// The start of a stopped finished agent (`@/agents/finishedStop`): its own tests cover it, here it is a promise the test resolves.
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), wakeFinished: vi.fn(), wakingUp: vi.fn() }));

const call = (nodeId: string, name: string, args: Record<string, unknown> = {}) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;

const element = (kind: "terminal" | "fleet" | "kanban", id: string, x: number) => ({ ...createNodeElement(kind, { x, y: 0 }), id }) as unknown as ExcalidrawElement;
const nodes = [element("terminal", "batman", 0), element("terminal", "cyborg", 1200), element("terminal", "aquaman", 2400), element("terminal", "sh", 3600), element("fleet", "chef", 4800)];
let scene: readonly ExcalidrawElement[] = nodes;
// What a canvas on screen is told to show: the scene the next call reads (`@/agents/sceneAccess`).
const updateScene = vi.fn((update: { elements: readonly ExcalidrawElement[] }) => {
  scene = update.elements;
});

const terminal = (id: string, name: string, agent: "claude" | "shell" = "claude") =>
  nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name, agent, cwd: "C:/code", shell: "default", command: "" } });

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => scene.filter((e) => !e.isDeleted), getSceneElementsIncludingDeleted: () => scene, updateScene } as never });
  await terminal("batman", "Batman");
  await terminal("cyborg", "Cyborg");
  await terminal("aquaman", "Aquaman");
  await terminal("sh", "Shell", "shell");
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef" } });
});
beforeEach(() => {
  scene = nodes;
  vi.mocked(notify).mockClear();
  vi.mocked(terminalText).mockClear();
  terminalStatusStore.getState().set("cyborg", { state: "running" });
  terminalStatusStore.getState().set("batman", { state: "running" });
});
afterEach(() => {
  // The seat a message held for a sub-agent is its own test's.
  for (const id of ["aquaman", "cyborg", "batman", "robin"]) releaseWake(id);
  agentActivityStore.setState({ activities: {} });
  wireActivityStore.setState({ pulses: {} });
});

describe("linked agents' tools", () => {
  it("are listed for agents after their own tools; a fleet has three of them, for the agents wired to it, and no link_agent", async () => {
    const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    expect(list.tools.map((t) => t.name)).toEqual(["declare_steps", "step", "report", "spawn_agent", "installed_extras", "make_worktree", "warm_worktree", "open_conversation", "quick_note", "linked_agents", "message_agent", "read_agent", "link_agent", "linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column", "rename_board", "delete_board", "open_board", "show_output", "output_guide", "draw", "read_drawings", "erase_drawing", "list_nodes", "delete_node", "create_group", "update_group", "arrange_group", "ungroup", "delete_group", "close_agent", "write_project_note", "delete_project_note", "list_presets", "create_preset", "update_preset", "preset_guide", "remember", "forget", "skills", "skill", "suggest", "run_command", "answer_dialog", "hand_off", "read_node", "notes", "memory"]);
    const manager = (await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    expect(manager.tools.map((t) => t.name)).toEqual(expect.arrayContaining(["linked_agents", "message_agent", "read_agent"]));
    expect(manager.tools.map((t) => t.name)).not.toContain("link_agent");
    // A Fleet reaches its mission's Manager with a tool of its own (`./router.test.ts`).
    expect(manager.tools.map((t) => t.name)).toContain("message_manager");
  });

  it("serve a fleet the agents its wire reaches, by the real wires of the canvas, and no other", async () => {
    // The canvas on screen keeps the Fleets' links as the scene has them (`@/canvas/canvasStore`).
    const draw = (elements: readonly ExcalidrawElement[]) => {
      scene = elements;
      canvasStore.setState({ links: fleetLinks(elements), frames: [] });
    };
    try {
      draw(nodes);
      expect(textOf(await call("chef", "linked_agents"))).toContain("No agent is wired to you");
      const refused = await call("chef", "message_agent", { agent: "Batman", text: "hi" });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain("No agent is wired to you");
      draw(withWire(nodes, "chef", "batman"));
      expect(JSON.parse(textOf(await call("chef", "linked_agents")))).toEqual([{ name: "Batman", id: "batman", state: "idle", relation: "linked" }]);
      expect(textOf(await call("chef", "message_agent", { agent: "batman", text: "Take the login bug." }))).toContain("Sent to Batman");
      expect(notify).toHaveBeenCalledWith("batman", expect.stringContaining("Message from Chef (the Fleet you are wired to"));
      expect(textOf(await call("chef", "read_agent", { agent: "Batman", lines: 5 }))).toBe("line 1\nline 2");
      expect(vi.mocked(terminalText)).toHaveBeenLastCalledWith("batman", 5);
      // Cyborg is on the canvas, wired to the Fleet by nothing: refused, though an agent link joins it to Batman.
      draw(withAgentLink(withWire(nodes, "chef", "batman"), "batman", "cyborg"));
      vi.mocked(notify).mockClear();
      const unwired = await call("chef", "message_agent", { agent: "Cyborg", text: "hi" });
      expect(unwired.isError).toBe(true);
      expect(textOf(unwired)).toContain('"Cyborg" is not wired to you. Wired: Batman.');
      expect(notify).not.toHaveBeenCalled();
      expect((await call("chef", "read_agent", { agent: "Cyborg" })).isError).toBe(true);
    } finally {
      canvasStore.setState({ links: {}, frames: [] });
    }
  });

  it("say no agent is linked when no wire joins the caller to another agent; a fleet's wire lists the Fleet, not an agent", async () => {
    scene = nodes;
    expect(textOf(await call("batman", "linked_agents"))).toContain("No agent is linked to you");
    const refused = await call("batman", "message_agent", { agent: "Cyborg", text: "hi" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("No agent is linked to you");
    // The Fleet that commands it is its own relation (`./handOff.test.ts`).
    scene = withWire(nodes, "chef", "batman");
    expect(JSON.parse(textOf(await call("batman", "linked_agents")))).toEqual([{ name: "Chef", id: "chef", state: "stopped", relation: "fleet" }]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("list the linked agents from either end, with their state and how they are linked", async () => {
    scene = withAgentLink(nodes, "batman", "cyborg");
    expect(JSON.parse(textOf(await call("batman", "linked_agents")))).toEqual([{ name: "Cyborg", id: "cyborg", state: "idle", relation: "linked" }]);
    expect(JSON.parse(textOf(await call("cyborg", "linked_agents")))).toEqual([{ name: "Batman", id: "batman", state: "idle", relation: "linked" }]);
    expect(textOf(await call("aquaman", "linked_agents"))).toContain("No agent is linked to you");
  });

  it("message a linked agent either way, typed as a [dummyPlane] line saying who sends it", async () => {
    scene = withAgentLink(nodes, "batman", "cyborg");
    const sent = await call("batman", "message_agent", { agent: "cyborg", text: "The API is ready,\nplease rebase." });
    expect(sent.isError).toBeUndefined();
    expect(textOf(sent)).toContain("Sent to Cyborg");
    expect(notify).toHaveBeenCalledWith("cyborg", expect.stringMatching(/^Message from Batman \(a linked agent.*\): The API is ready, please rebase\.$/));
    // The light runs from the wire's start (batman) to its end (cyborg).
    expect(wireActivityStore.getState().pulses.cyborg).toMatchObject({ direction: "toAgent", fleetId: "batman" });
    await call("cyborg", "message_agent", { agent: "Batman", text: "Rebased." });
    expect(notify).toHaveBeenLastCalledWith("batman", expect.stringContaining("Message from Cyborg"));
    // Back the other way along the same wire.
    expect(wireActivityStore.getState().pulses.cyborg).toMatchObject({ direction: "toFleet", fleetId: "batman" });
  });

  describe("message a linked chat, and say truly what became of the message", () => {
    beforeEach(() => nodesStore.getState().update("cyborg", { engine: { threadId: "t-cyborg", model: "m" } } as never));
    afterEach(() => {
      nodesStore.getState().update("cyborg", { engine: undefined } as never);
      vi.mocked(notify).mockReset();
      vi.useRealTimers();
    });
    const told = async (outcome: "handed" | "sent" | "held") => {
      vi.mocked(notify).mockImplementation((_id, _line, typed) => typed?.(outcome));
      scene = withAgentLink(nodes, "batman", "cyborg");
      return textOf(await call("batman", "message_agent", { agent: "cyborg", text: "Rebase, please." }));
    };

    it("handed over at its next step, its work not stopped", async () => {
      expect(await told("handed")).toMatch(/^Cyborg was at work: it got your message after its last step, its work not stopped/);
    });

    it("sent, the chat at rest", async () => {
      expect(await told("sent")).toMatch(/^Sent to Cyborg\./);
    });

    it("held, its turn stopped: not delivered", async () => {
      expect(await told("held")).toMatch(/^Cyborg's turn was stopped .*held, not delivered/);
    });

    it("still waiting for its step after half a second: on its way, and the sender told later if it is held", async () => {
      vi.useFakeTimers();
      let later: ((outcome: "held") => void) | undefined;
      vi.mocked(notify).mockImplementation((_id, _line, typed) => void (later = typed));
      scene = withAgentLink(nodes, "batman", "cyborg");
      agentActivityStore.getState().apply({ nodeId: "cyborg", activity: "working", since: 1 });
      const answer = call("batman", "message_agent", { agent: "cyborg", text: "Rebase, please." });
      await vi.advanceTimersByTimeAsync(TOLD_WITHIN_MS);
      expect(textOf(await answer)).toMatch(/^Cyborg is at work: dummyPlane hands it your message after its current step, without stopping it\. Do not send it again/);
      later?.("held");
      await vi.advanceTimersByTimeAsync(0);
      expect(notify).toHaveBeenLastCalledWith("batman", expect.stringMatching(/^Cyborg's turn was stopped before it read your message/));
      agentActivityStore.getState().remove("cyborg");
    });
  });

  it("refuse an agent that is not linked, naming those that are, and send nothing", async () => {
    scene = withAgentLink(nodes, "batman", "cyborg");
    const refused = await call("batman", "message_agent", { agent: "Aquaman", text: "hi" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe('"Aquaman" is not linked to you. Linked: Cyborg. To reach another agent on your canvas, link yourself to it first with link_agent.');
    expect((await call("batman", "read_agent", { agent: "Aquaman" })).isError).toBe(true);
    expect(notify).not.toHaveBeenCalled();
    expect(terminalText).not.toHaveBeenCalled();
  });

  it("refuse once the wire is deleted: unlinking is deleting the wire", async () => {
    const linked = withAgentLink(nodes, "batman", "cyborg");
    scene = linked.map((e) => (e.type === "arrow" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    expect((await call("batman", "message_agent", { agent: "Cyborg", text: "hi" })).isError).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it("refuse an empty message and a stopped agent; hold a message while a dialog waits for the user", async () => {
    scene = withAgentLink(nodes, "batman", "cyborg");
    expect(textOf(await call("batman", "message_agent", { agent: "Cyborg", text: "  " }))).toBe("Nothing to send (text).");
    expect(textOf(await call("batman", "message_agent", { agent: "Cyborg" }))).toBe("Nothing to send (text).");
    expect(textOf(await call("batman", "message_agent", { text: "hi" }))).toBe("Name the linked agent (agent).");
    terminalStatusStore.getState().set("cyborg", { state: "stopped" });
    expect(textOf(await call("batman", "message_agent", { agent: "Cyborg", text: "hi" }))).toContain("Cyborg is stopped");
    expect(notify).not.toHaveBeenCalled();
    terminalStatusStore.getState().set("cyborg", { state: "running" });
    agentActivityStore.setState({ activities: { cyborg: { activity: "waiting", since: 1 } } });
    expect(textOf(await call("batman", "message_agent", { agent: "Cyborg", text: "hi" }))).toContain("typed as soon as it is answered");
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("never reach a plain shell, even wired: it would run the message as a command", async () => {
    // A wire drawn to a shell some other way than "+ Link".
    scene = withWire(nodes, "batman", "sh");
    expect(textOf(await call("batman", "linked_agents"))).toContain("No agent is linked to you");
    expect((await call("batman", "message_agent", { agent: "Shell", text: "rm -rf ." })).isError).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  it("read the end of a linked agent's terminal, 50 lines by default, 200 at most", async () => {
    scene = withAgentLink(nodes, "batman", "cyborg");
    expect(textOf(await call("batman", "read_agent", { agent: "Cyborg" }))).toBe("line 1\nline 2");
    expect(terminalText).toHaveBeenLastCalledWith("cyborg", 50);
    await call("cyborg", "read_agent", { agent: "batman", lines: 5000 });
    expect(terminalText).toHaveBeenLastCalledWith("batman", 200);
  });

  it("see a sub-agent and its parent as linked through spawn_agent's wire", async () => {
    await nodesStore.getState().update("aquaman", { spawnedBy: "batman" });
    try {
      scene = withWire(nodes, "batman", "aquaman", "calm", true);
      expect(JSON.parse(textOf(await call("batman", "linked_agents")))).toMatchObject([{ name: "Aquaman", relation: "sub-agent" }]);
      expect(JSON.parse(textOf(await call("aquaman", "linked_agents")))).toMatchObject([{ name: "Batman", relation: "parent" }]);
    } finally {
      await nodesStore.getState().update("aquaman", { spawnedBy: undefined });
    }
  });

  it("refuse a sub-agent still starting: its shell runs before its Claude", async () => {
    scene = withWire(nodes, "batman", "aquaman", "calm", true);
    terminalStatusStore.getState().set("aquaman", { state: "running" });
    markLaunching("aquaman", true);
    try {
      expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: "hi" }))).toContain("Aquaman is still starting");
      expect(notify).not.toHaveBeenCalled();
    } finally {
      markLaunching("aquaman", false);
    }
    expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: "hi" }))).toContain("Sent to Aquaman");
  });
});

describe("new work for a sub-agent that reported", () => {
  const payloadOf = (id: string) => terminalOf(nodesStore.getState().nodes[id])!;
  const FINISHED = { title: "005 W1 mint.py implementer", task: "Implement mint.py for W1.", lastReport: { status: "done" as const, summary: "mint.py is in." } };
  const NEW_WORK = "Write the 007 tests for mint.py, then report.";

  beforeEach(() => {
    scene = withWire(nodes, "batman", "aquaman", "calm", true);
    terminalStatusStore.getState().set("aquaman", { state: "running" });
    nodesStore.getState().update("aquaman", { spawnedBy: "batman", ...FINISHED });
    // As in the app, where the typed message clears the report (`onNewWork`): its work is read before it is sent.
    vi.mocked(notify).mockImplementation((id) => nodesStore.getState().update(id, { lastReport: undefined }));
    vi.mocked(sendCommand).mockClear();
  });
  afterEach(() => {
    vi.mocked(notify).mockImplementation(() => undefined);
    nodesStore.getState().update("aquaman", { spawnedBy: undefined, title: "", task: undefined, lastReport: undefined, staleTitle: undefined, agent: "claude" });
    nodesStore.getState().update("cyborg", { title: "", task: undefined, lastReport: undefined });
  });

  it("takes the title its parent gives, and the message as its task", async () => {
    expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" }))).toContain("Sent to Aquaman");
    expect(payloadOf("aquaman")).toMatchObject({ title: "007 mint.py tests", task: NEW_WORK });
    expect(payloadOf("aquaman").staleTitle).toBeUndefined();
    expect(spawnedTask(payloadOf("aquaman"))?.line).toBe("007 mint.py tests");
    // The message itself goes as any other; then its Claude session takes the title as its name.
    expect(notify).toHaveBeenCalledWith("aquaman", expect.stringMatching(/^Message from Batman .*: Write the 007 tests for mint\.py, then report\.$/));
    expect(sendCommand).toHaveBeenCalledExactlyOnceWith("aquaman", "/rename 007 mint.py tests");
    expect(vi.mocked(notify).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(sendCommand).mock.invocationCallOrder[0]);
  });

  it("counts the re-tasked sub-agent at work again: it holds a seat once more", async () => {
    // Its report was marked for the app's run when it reported.
    markReported("aquaman");
    expect(atWork("aquaman")).toBe(false);
    await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" });
    expect(atWork("aquaman")).toBe(true);
  });

  it("renames only a Claude session: a Codex sub-agent takes the title on its terminal alone", async () => {
    nodesStore.getState().update("aquaman", { agent: "codex" });
    await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" });
    expect(payloadOf("aquaman").title).toBe("007 mint.py tests");
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it("without a title keeps it, but its line and the duplicate guard say the new task", async () => {
    await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK });
    expect(payloadOf("aquaman")).toMatchObject({ title: "005 W1 mint.py implementer", task: NEW_WORK, staleTitle: true });
    // No title, no new name: its session keeps the one it has.
    expect(sendCommand).not.toHaveBeenCalled();
    const line = spawnedTask(payloadOf("aquaman"))?.line;
    expect(line).toBe("Write the 007 tests for mint.py, then report");
    // Its report cleared by the message, it is at work again, on the new task.
    expect(payloadOf("aquaman").lastReport).toBeUndefined();
    expect(activeWork("w1", ["batman"])).toEqual([expect.objectContaining({ agentId: "aquaman", title: line, brief: NEW_WORK })]);
  });

  it("takes a title given with later work, cut as spawn_agent cuts one", async () => {
    await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK });
    nodesStore.getState().update("aquaman", { lastReport: FINISHED.lastReport });
    await call("batman", "message_agent", { agent: "Aquaman", text: "Fix the 008 bug.", title: `008 ${"x".repeat(80)}` });
    expect(payloadOf("aquaman").title).toHaveLength(60);
    expect(payloadOf("aquaman")).toMatchObject({ task: "Fix the 008 bug." });
    expect(payloadOf("aquaman").staleTitle).toBeUndefined();
  });

  it("never keeps a long task cut inside an emoji: read_node says it through Rust, which refuses half of one", async () => {
    // 🎉 straddles the cut: its first half would be the last unit kept.
    await call("batman", "message_agent", { agent: "Aquaman", text: `${"x".repeat(MAX_STORED_TASK - 1)}🎉 then report.` });
    expect(payloadOf("aquaman").task).toBe("x".repeat(MAX_STORED_TASK - 1));
  });

  it("changes nothing for a sub-agent still on its task, nor for a message not sent", async () => {
    nodesStore.getState().update("aquaman", { lastReport: undefined });
    await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" });
    expect(payloadOf("aquaman")).toMatchObject({ title: FINISHED.title, task: FINISHED.task });
    nodesStore.getState().update("aquaman", { lastReport: FINISHED.lastReport });
    terminalStatusStore.getState().set("aquaman", { state: "stopped" });
    // Refused, not started again: it has no conversation to take up (no Claude session id). With one, its parent's
    // message wakes it (below, "to a finished sub-agent whose session dummyPlane stopped").
    expect((await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" })).isError).toBe(true);
    expect(payloadOf("aquaman")).toMatchObject({ title: FINISHED.title, task: FINISHED.task });
    expect(sendCommand).not.toHaveBeenCalled();
  });

  describe("to a finished sub-agent whose session dummyPlane stopped", () => {
    let wake: (ready: boolean) => void;
    /** The start under way, as `wakingUp` gives it back until it ends. */
    let starting: Promise<boolean> | undefined;
    beforeEach(() => {
      nodesStore.getState().update("aquaman", { sessionId: "s-aquaman", stoppedFinished: true });
      terminalStatusStore.getState().set("aquaman", { state: "exited", code: 1 });
      starting = undefined;
      vi.mocked(wakeFinished).mockReset().mockImplementation(() => (starting ??= new Promise<boolean>((resolve) => (wake = resolve))));
      vi.mocked(wakingUp).mockReset().mockImplementation(() => starting);
    });
    afterEach(() => {
      vi.mocked(wakingUp).mockReset();
      nodesStore.getState().update("aquaman", { sessionId: undefined, stoppedFinished: undefined });
    });

    it("starts it again on its conversation, and types the message once its session is ready", async () => {
      const result = await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain("Aquaman was asleep (its session stopped to free memory)");
      expect(wakeFinished).toHaveBeenCalledExactlyOnceWith("aquaman", expect.any(Function));
      // Its new work is its own at once; nothing is typed while its session opens: it would land in its shell.
      expect(payloadOf("aquaman")).toMatchObject({ title: "007 mint.py tests", task: NEW_WORK });
      expect(notify).not.toHaveBeenCalled();
      expect(sendCommand).not.toHaveBeenCalled();
      terminalStatusStore.getState().set("aquaman", { state: "running" });
      wake(true);
      await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("aquaman", expect.stringContaining(NEW_WORK)));
      expect(sendCommand).toHaveBeenCalledExactlyOnceWith("aquaman", "/rename 007 mint.py tests");
    });

    it("waits for the same start with a second message, and tells the sender when it does not start", async () => {
      await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK });
      await call("batman", "message_agent", { agent: "Aquaman", text: "And the 008 bug." });
      expect(wakeFinished).toHaveBeenCalledTimes(1);
      wake(false);
      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2));
      expect(vi.mocked(notify).mock.calls).toEqual([
        ["batman", "Aquaman did not start again, or its session did not open: your message was not sent."],
        ["batman", "Aquaman did not start again, or its session did not open: your message was not sent."],
      ]);
    });

    it("is refused while the cap is full, as a message to any finished sub-agent is: it would take a seat, and nothing starts", async () => {
      const cap = subagentSettingsStore.getState().maxSpawned;
      nodesStore.getState().update("cyborg", { spawnedBy: "batman" });
      subagentSettingsStore.setState({ maxSpawned: 1 });
      try {
        const refused = await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK });
        expect(refused.isError).toBe(true);
        expect(textOf(refused)).toContain("No seat is free: 1 of 1 sub-agent at work");
        expect(wakeFinished).not.toHaveBeenCalled();
        expect(payloadOf("aquaman").lastReport).toEqual(FINISHED.lastReport);
      } finally {
        subagentSettingsStore.setState({ maxSpawned: cap });
        nodesStore.getState().update("cyborg", { spawnedBy: undefined });
      }
    });

    it("holds the seat of the session it starts, takes a second message to it for no new seat, and lets go when the session does not open", async () => {
      const cap = subagentSettingsStore.getState().maxSpawned;
      subagentSettingsStore.setState({ maxSpawned: 1 });
      try {
        expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK }))).toContain("starts again on its own conversation");
        expect(fullCap()).toMatchObject({ held: 1, max: 1 });
        expect((await call("batman", "message_agent", { agent: "Aquaman", text: "And the 008 bug." })).isError).toBeUndefined();
        wake(false);
        await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("batman", expect.stringContaining("did not start again")));
        expect(fullCap()).toBeNull();
      } finally {
        subagentSettingsStore.setState({ maxSpawned: cap });
      }
    });

    it("refuses a linked peer's message that would start its session again with the cap full, as its parent's is", async () => {
      const cap = subagentSettingsStore.getState().maxSpawned;
      // Cyborg, a sub-agent at work, holds the one seat; it is not Aquaman's parent, so its message is no new work.
      nodesStore.getState().update("cyborg", { spawnedBy: "batman" });
      scene = withAgentLink(nodes, "cyborg", "aquaman");
      subagentSettingsStore.setState({ maxSpawned: 1 });
      try {
        const refused = await call("cyborg", "message_agent", { agent: "Aquaman", text: "Which fixture did you use?" });
        expect(refused.isError).toBe(true);
        expect(textOf(refused)).toContain("No seat is free: 1 of 1 sub-agent at work");
        expect(wakeFinished).not.toHaveBeenCalled();
      } finally {
        subagentSettingsStore.setState({ maxSpawned: cap });
        nodesStore.getState().update("cyborg", { spawnedBy: undefined });
      }
    });

    it("wakes an agent asleep since it rested idle for any agent wired to it, lists it asleep, and leaves one the user stopped refused", async () => {
      // Batman, a top agent, slept after ten idle minutes (`@/agents/idleStop`): Aquaman, wired to it, wakes it.
      nodesStore.getState().update("batman", { sessionId: "s-batman", stoppedIdle: true });
      terminalStatusStore.getState().set("batman", { state: "exited", code: null });
      try {
        expect(JSON.parse(textOf(await call("aquaman", "linked_agents")))).toEqual([expect.objectContaining({ name: "Batman", state: "asleep" })]);
        const result = await call("aquaman", "message_agent", { agent: "Batman", text: "The 007 tests pass." });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain("Batman was asleep (its session stopped to free memory): it starts again on its own conversation");
        expect(wakeFinished).toHaveBeenCalledWith("batman", expect.any(Function));
        // Stopped by the user's hand, it is theirs: refused, and listed stopped.
        vi.mocked(wakeFinished).mockClear();
        starting = undefined;
        nodesStore.getState().update("batman", { stoppedIdle: undefined });
        terminalStatusStore.getState().set("batman", { state: "stopped" });
        expect(JSON.parse(textOf(await call("aquaman", "linked_agents")))).toEqual([expect.objectContaining({ name: "Batman", state: "stopped" })]);
        expect((await call("aquaman", "message_agent", { agent: "Batman", text: "The 007 tests pass." })).isError).toBe(true);
        expect(wakeFinished).not.toHaveBeenCalled();
      } finally {
        nodesStore.getState().update("batman", { sessionId: undefined, stoppedIdle: undefined });
        terminalStatusStore.getState().set("batman", { state: "running" });
      }
    });

    it("wakes a finished sub-agent stopped since an app restart for its parent's new work", async () => {
      nodesStore.getState().update("aquaman", { stoppedFinished: undefined });
      terminalStatusStore.getState().set("aquaman", { state: "stopped" });
      expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK }))).toContain("starts again on its own conversation");
      expect(wakeFinished).toHaveBeenCalledWith("aquaman", expect.any(Function));
    });
  });

  describe("while the cap on sub-agents running at once is full", () => {
    let cap: number;
    beforeEach(() => {
      cap = subagentSettingsStore.getState().maxSpawned;
      // Cyborg, another sub-agent of Batman's, is at work: the one seat of the cap. Aquaman's report freed its own.
      nodesStore.getState().update("cyborg", { spawnedBy: "batman" });
      scene = withWire(withWire(nodes, "batman", "aquaman", "calm", true), "batman", "cyborg", "calm", true);
      subagentSettingsStore.setState({ maxSpawned: 1 });
      markReported("aquaman");
    });
    afterEach(() => {
      subagentSettingsStore.setState({ maxSpawned: cap });
      nodesStore.getState().update("cyborg", { spawnedBy: undefined });
      unmarkReported("aquaman");
      unmarkReported("cyborg");
    });

    it("refuses new work for a sub-agent that reported, which would take a seat: it says who holds the seats and what to do, and changes nothing", async () => {
      const refused = await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK, title: "007 mint.py tests" });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toMatch(
        /^No seat is free: 1 of 1 sub-agent at work \(the most sub-agents at once, set in dummyPlane's Settings and shared by every project\): Cyborg \(code\)\. Not sent: Aquaman has reported, and new work would take a seat again\. /,
      );
      // Batman has a shell: it may be told to do the work itself.
      expect(textOf(refused)).toContain("Wait for one to report and send it again, or do this work yourself.");
      expect(textOf(refused)).toContain("A message that only answers an agent still at work goes through.");
      // Nothing typed, nothing renamed, its report still standing and no seat taken.
      expect(notify).not.toHaveBeenCalled();
      expect(sendCommand).not.toHaveBeenCalled();
      expect(payloadOf("aquaman")).toMatchObject({ title: FINISHED.title, task: FINISHED.task, lastReport: FINISHED.lastReport });
      expect(atWork("aquaman")).toBe(false);
    });

    it("tells a manager sub-agent to wait for its own and ask its parent, never to do the work itself", async () => {
      nodesStore.getState().update("batman", { coordinator: true });
      try {
        const refused = await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK });
        expect(refused.isError).toBe(true);
        expect(textOf(refused)).toContain("tell your parent with message_agent");
        expect(textOf(refused)).not.toContain("do this work yourself");
      } finally {
        nodesStore.getState().update("batman", { coordinator: undefined });
      }
    });

    it("lets a message through to an agent still at work, and an answer that starts no work: neither takes a seat", async () => {
      // Cyborg holds the seat itself: a message to it is no new seat.
      expect(textOf(await call("batman", "message_agent", { agent: "Cyborg", text: "Use the other fixture." }))).toContain("Sent to Cyborg");
      expect(notify).toHaveBeenCalledWith("cyborg", expect.stringContaining("Use the other fixture."));
      // A sub-agent answering its parent starts no work for anyone.
      expect(textOf(await call("cyborg", "message_agent", { agent: "Batman", text: "The fixture is in." }))).toContain("Sent to Batman");
    });

    // The report is kept with the node (`lastReport`), the set `markReported` fills only for the app's run: a line from a
    // linked peer, not the parent, wakes the reported agent into work all the same (`onNewWork`), whether the app ran
    // since its report or was restarted since.
    for (const [when, restart] of [
      ["while the app runs", () => undefined],
      [
        "after an app restart",
        () => {
          // What the next start has of it: the node as saved and read back, and no set of the sub-agents that reported.
          expect(readTerminalPayload(JSON.parse(JSON.stringify(payloadOf("aquaman"))))).toMatchObject({ spawnedBy: "batman", lastReport: FINISHED.lastReport });
          unmarkReported("aquaman");
        },
      ],
    ] as const) {
      describe(`a line from a linked peer to a sub-agent that reported, ${when}`, () => {
        beforeEach(() => {
          restart();
          scene = withAgentLink(scene, "cyborg", "aquaman");
        });

        it("is refused while the cap is full, as its parent's new work is: it would take a seat, and nothing is typed", async () => {
          const refused = await call("cyborg", "message_agent", { agent: "Aquaman", text: "FYI the fixture changed." });
          expect(refused.isError).toBe(true);
          expect(textOf(refused)).toContain("No seat is free: 1 of 1 sub-agent at work");
          expect(textOf(refused)).toContain("Not sent: Aquaman has reported, and new work would take a seat again.");
          expect(notify).not.toHaveBeenCalled();
          // Its report stands, and it holds no seat: the cap still has the one seat Cyborg holds.
          expect(payloadOf("aquaman").lastReport).toEqual(FINISHED.lastReport);
          expect(atWork("aquaman")).toBe(false);
          expect(fullCap()).toMatchObject({ held: 1, max: 1 });
        });

        it("takes the seat it wakes the agent into when one is free, and keeps it once typed", async () => {
          subagentSettingsStore.setState({ maxSpawned: 2 });
          expect(textOf(await call("cyborg", "message_agent", { agent: "Aquaman", text: "FYI the fixture changed." }))).toContain("Sent to Aquaman");
          // Typed (the report cleared): working, and counted, never seatless.
          expect(payloadOf("aquaman").lastReport).toBeUndefined();
          expect(atWork("aquaman")).toBe(true);
          expect(fullCap()).toMatchObject({ held: 2, max: 2 });
          // A second line to it, now at work, is no new seat; another reported sub-agent's would be refused.
          expect(textOf(await call("cyborg", "message_agent", { agent: "Aquaman", text: "And the other one." }))).toContain("Sent to Aquaman");
        });
      });
    }

    it("leaves a mission's team agent alone: its Manager's Max active agents counts it, not this cap", async () => {
      await terminal("robin", "Robin");
      await nodesStore.getState().create("mgr", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Manager", agent: "claude", cwd: "C:/code", shell: "default", command: "", role: "manager", fleet: "chef" } });
      scene = withAgentLink([...scene, element("terminal", "robin", 6000)], "cyborg", "robin");
      nodesStore.getState().update("robin", { spawnedBy: "mgr", ...FINISHED });
      terminalStatusStore.getState().set("robin", { state: "running" });
      try {
        expect(textOf(await call("cyborg", "message_agent", { agent: "Robin", text: "FYI the fixture changed." }))).toContain("Sent to Robin");
        expect(fullCap()).toMatchObject({ held: 1, max: 1 });
      } finally {
        terminalStatusStore.getState().set("robin", { state: "stopped" });
        nodesStore.getState().update("robin", { spawnedBy: undefined, lastReport: undefined });
      }
    });

    it("holds the seat of each sub-agent it re-tasks from its message: two messages in a row cannot both pass a cap with one seat left", async () => {
      subagentSettingsStore.setState({ maxSpawned: 2 });
      await terminal("robin", "Robin");
      scene = withWire([...scene, element("terminal", "robin", 6000)], "batman", "robin", "calm", true);
      nodesStore.getState().update("robin", { spawnedBy: "batman", ...FINISHED });
      terminalStatusStore.getState().set("robin", { state: "running" });
      markReported("robin");
      // Typing waits (a dialog is open): their reports stand, as they do until the message is typed.
      vi.mocked(notify).mockImplementation(() => undefined);
      try {
        expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK }))).toContain("Sent to Aquaman");
        const refused = await call("batman", "message_agent", { agent: "Robin", text: NEW_WORK });
        expect(refused.isError).toBe(true);
        expect(textOf(refused)).toContain("No seat is free: 2 of 2 sub-agents at work");
        expect(textOf(refused)).toContain("Aquaman");
        expect(atWork("robin")).toBe(false);
        // A second message to the one that holds the seat is no new seat.
        expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: "And the 008 bug." }))).toContain("Sent to Aquaman");
        // Typed at last (its report cleared): the seat is its own state's now, and stays held.
        nodesStore.getState().update("aquaman", { lastReport: undefined });
        expect(atWork("aquaman")).toBe(true);
        expect((await call("batman", "message_agent", { agent: "Robin", text: NEW_WORK })).isError).toBe(true);
      } finally {
        terminalStatusStore.getState().set("robin", { state: "stopped" });
        nodesStore.getState().update("robin", { spawnedBy: undefined, lastReport: undefined });
        unmarkReported("robin");
      }
    });

    it("lets go of the seat a message held when it is never typed", async () => {
      vi.mocked(notify).mockImplementation(() => undefined);
      subagentSettingsStore.setState({ maxSpawned: 2 });
      expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK }))).toContain("Sent to Aquaman");
      expect(fullCap()).toMatchObject({ held: 2 });
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now + WAKE_HOLD_MS + 1);
      try {
        expect(fullCap()).toBeNull();
        expect(atWork("aquaman")).toBe(false);
      } finally {
        clock.mockRestore();
      }
    });

    it("goes through again once a report frees a seat, and takes it", async () => {
      expect((await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK })).isError).toBe(true);
      markReported("cyborg");
      expect(textOf(await call("batman", "message_agent", { agent: "Aquaman", text: NEW_WORK }))).toContain("Sent to Aquaman");
      expect(atWork("aquaman")).toBe(true);
    });
  });

  it("changes nothing between linked peers, nor from a sub-agent to its parent", async () => {
    scene = withAgentLink(nodes, "batman", "cyborg");
    nodesStore.getState().update("cyborg", FINISHED);
    await call("batman", "message_agent", { agent: "Cyborg", text: NEW_WORK, title: "007 mint.py tests" });
    expect(payloadOf("cyborg")).toMatchObject({ title: FINISHED.title, task: FINISHED.task });
    expect(payloadOf("cyborg").staleTitle).toBeUndefined();
    expect(notify).toHaveBeenCalledWith("cyborg", expect.stringContaining(NEW_WORK));
    expect(sendCommand).not.toHaveBeenCalled();
    // The other way along a spawn wire: a parent is no sub-agent of its child.
    scene = withWire(nodes, "batman", "aquaman", "calm", true);
    nodesStore.getState().update("batman", { lastReport: FINISHED.lastReport });
    try {
      await call("aquaman", "message_agent", { agent: "Batman", text: NEW_WORK, title: "007 mint.py tests" });
      expect(payloadOf("batman")).toMatchObject({ title: "" });
      expect(payloadOf("batman").task).toBeUndefined();
    } finally {
      nodesStore.getState().update("batman", { lastReport: undefined });
    }
  });
});

describe("link_agent: an agent links itself to the one it talks with", () => {
  const SESSION = "5f0d7a52-1c2e-4a73-9b8e-0a1b2c3d4e5f";
  /** Zorro, whose id is none of its names: the one the tests link to. */
  const ZED = "zed-1c9";
  const world = [...nodes, element("terminal", ZED, 6000), element("terminal", "twin1", 7200), element("terminal", "twin2", 8400), element("kanban", "board1", 9600)];
  const wires = () => scene.filter((e) => !e.isDeleted && e.type === "arrow") as ExcalidrawArrowElement[];
  const ends = (wire: ExcalidrawArrowElement) => [wire.startBinding?.elementId, wire.endBinding?.elementId];
  /** Where each node stands: a link moves none, and puts none in a group. */
  const placed = (elements: readonly ExcalidrawElement[]) => elements.filter((e) => e.type !== "arrow").map(({ id, x, y, width, height, frameId, groupIds }) => ({ id, x, y, width, height, frameId, groupIds }));

  beforeAll(async () => {
    await terminal(ZED, "Zorro");
    await terminal("twin1", "Twin");
    await terminal("twin2", "Twin");
    await nodesStore.getState().create("board1", { workspaceId: "w1", kind: "kanban", payload: { columns: [{ id: "todo", title: "To do", cardIds: [] }], cards: {} } as never });
    // The same name on another canvas, and an agent there.
    await nodesStore.getState().create("wonder", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Wonder", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    await nodesStore.getState().create("wanda", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Wanda", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    await nodesStore.getState().create("zorro2", { workspaceId: "w2", kind: "terminal", payload: { title: "", name: "Zorro", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    nodesStore.getState().update(ZED, { title: 'Review the "API"', sessionId: SESSION });
    for (const id of [ZED, "wonder", "wanda"]) terminalStatusStore.getState().set(id, { state: "running" });
  });
  beforeEach(() => {
    scene = world;
    updateScene.mockClear();
  });

  it("draws one dashed talk wire between the two, and moves, groups and undoes nothing", async () => {
    const before = placed(world);
    const result = await call("batman", "link_agent", { agent: "Zorro" });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("Linked to Zorro");
    expect(textOf(result)).toContain("message_agent and read_agent reach it now");
    const [wire, ...others] = wires();
    expect(others).toEqual([]);
    expect(ends(wire)).toEqual(["batman", ZED]);
    expect(isTalkWire(wire)).toBe(true);
    expect(wire.strokeStyle).toBe("dashed");
    expect(placed(scene)).toEqual(before);
    expect(scene.filter((e) => e.type === "frame")).toEqual([]);
    // On screen it is written outside the user's undo history, as a message's talk wire is.
    expect(updateScene).toHaveBeenCalledTimes(1);
    expect(updateScene.mock.calls[0][0]).toMatchObject({ captureUpdate: "never" });
    // No message passed: Zorro is only told, in one line, that Batman linked itself to it; no light along the new wire.
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(ZED, expect.stringContaining("Batman (batman) linked itself to you"));
    expect(wireActivityStore.getState().pulses).toEqual({});
  });

  it("says nothing was sent to an agent not at work now, and sends nothing", async () => {
    const result = await call("batman", "link_agent", { agent: "twin1" });
    expect(textOf(result)).toContain("Nothing was sent to it: it is not at work now");
    expect(notify).not.toHaveBeenCalled();
  });

  it("tells the user once, with an Undo that takes the wire away while it stands as the agent drew it (audit 3 F-56)", async () => {
    vi.mocked(agentChanged).mockClear();
    await call("batman", "link_agent", { agent: "Zorro" });
    expect(agentChanged).toHaveBeenCalledTimes(1);
    const change = vi.mocked(agentChanged).mock.calls[0][0];
    expect(change).toMatchObject({ agentId: "batman", workspaceId: "w1", nodeId: "batman", text: { who: "Batman", what: "Zorro", did: "linked itself to it" } });
    expect(wires()).toHaveLength(1);
    expect(await change.undo?.()).toEqual({ done: true });
    expect(wires()).toEqual([]);
    // A call that changed nothing says nothing: already linked, or refused.
    vi.mocked(agentChanged).mockClear();
    await call("batman", "link_agent", { agent: "Zorro" });
    await call("batman", "link_agent", { agent: "Zorro" });
    await call("batman", "link_agent", { agent: "Nobody" });
    expect(agentChanged).toHaveBeenCalledTimes(1);
  });

  it("then lets both message and read each other, and list each other, over that one wire", async () => {
    await call("batman", "link_agent", { agent: "Zorro" });
    expect(textOf(await call("batman", "message_agent", { agent: "Zorro", text: "The API is ready." }))).toContain("Sent to Zorro");
    expect(notify).toHaveBeenLastCalledWith(ZED, expect.stringMatching(/^Message from Batman .*: The API is ready\.$/));
    expect(textOf(await call(ZED, "message_agent", { agent: "Batman", text: "Thanks." }))).toContain("Sent to Batman");
    expect(notify).toHaveBeenLastCalledWith("batman", expect.stringContaining("Message from Zorro"));
    expect(textOf(await call("batman", "read_agent", { agent: "Zorro" }))).toBe("line 1\nline 2");
    expect(terminalText).toHaveBeenLastCalledWith(ZED, 50);
    expect(textOf(await call(ZED, "read_agent", { agent: "Batman" }))).toBe("line 1\nline 2");
    expect(terminalText).toHaveBeenLastCalledWith("batman", 50);
    expect(JSON.parse(textOf(await call("batman", "linked_agents")))).toMatchObject([{ name: "Zorro", id: ZED, relation: "linked" }]);
    expect(JSON.parse(textOf(await call(ZED, "linked_agents")))).toMatchObject([{ name: "Batman", id: "batman", relation: "linked" }]);
    // The messages found the wire: none drawn over it.
    expect(wires()).toHaveLength(1);
  });

  it.each([
    ["its name, whatever the case", "zORRO"],
    ["its title, the name Claude's other sessions see", "review the api"],
    ["its title as it was typed, quotes and all", 'Review the "API"'],
    ["a dummyplane:// link, as its terminal's menu copies it", `dummyplane://terminal/${ZED}`],
    ["that link between angle brackets, as a chat pastes it", `<dummyplane://terminal/${ZED}>`],
    ["its node id", ZED],
    ["its Claude session id", SESSION],
    ["its session id in capitals", SESSION.toUpperCase()],
  ])("links by %s", async (_how, agent) => {
    const result = await call("batman", "link_agent", { agent });
    expect(textOf(result)).toContain("Linked to Zorro");
    expect(wires().map(ends)).toEqual([["batman", ZED]]);
  });

  it("takes the agent of the caller's own canvas when another has the same name", async () => {
    expect(textOf(await call("batman", "link_agent", { agent: "Zorro" }))).toContain("Linked to Zorro");
    expect(wires().map(ends)).toEqual([["batman", ZED]]);
  });

  it("says it is already linked to an agent joined to it by any wire, either way round, and writes nothing", async () => {
    for (const joined of [withAgentLink(world, "batman", ZED), withAgentLink(world, ZED, "batman"), withWire(world, "batman", ZED, "calm", true)]) {
      scene = joined;
      updateScene.mockClear();
      const result = await call("batman", "link_agent", { agent: "Zorro" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toBe("Already linked to Zorro: message_agent and read_agent reach it. Nothing was changed.");
      expect(scene).toBe(joined);
      expect(updateScene).not.toHaveBeenCalled();
    }
    // Asked a second time, or from the other end: the same.
    scene = world;
    await call("batman", "link_agent", { agent: "Zorro" });
    updateScene.mockClear();
    expect(textOf(await call("batman", "link_agent", { agent: "Zorro" }))).toContain("Already linked to Zorro");
    expect(textOf(await call(ZED, "link_agent", { agent: "Batman" }))).toContain("Already linked to Batman");
    expect(updateScene).not.toHaveBeenCalled();
    expect(wires()).toHaveLength(1);
  });

  it("refuses to link an agent to itself, named any way", async () => {
    for (const agent of ["Batman", "batman", "dummyplane://terminal/batman"]) {
      const result = await call("batman", "link_agent", { agent });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe("That is you: link_agent links you to another agent.");
    }
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("links to an agent of another tab of its project by its id or its link alone, and never to another project's (`./elsewhereLinks.test.ts`)", async () => {
    terminalStatusStore.getState().set("wonder", { state: "running" });
    try {
      // Another project's, as a workspace whose project is not known is taken for: refused, however named.
      for (const agent of ["Wonder", "wonder", "dummyplane://terminal/wonder"]) {
        elsewhereLinksStore.setState({ links: [], loaded: true });
        const result = await call("batman", "link_agent", { agent });
        expect(result.isError).toBe(true);
        expect(elsewhereLinksStore.getState().links).toEqual([]);
      }
      workspaceProjectsStore.setState({ projectOf: { w1: "p", w2: "p" } });
      for (const agent of ["wonder", "dummyplane://terminal/wonder"]) {
        elsewhereLinksStore.setState({ links: [], loaded: true });
        const result = await call("batman", "link_agent", { agent });
        expect(result.isError).toBeUndefined();
        expect(textOf(result)).toContain("Linked to Wonder, an agent of ");
        expect(elsewhereLinksStore.getState().links).toHaveLength(1);
      }
      // A name is this canvas's: none here has it.
      const named = await call("batman", "link_agent", { agent: "Wonder" });
      expect(named.isError).toBe(true);
      expect(textOf(named)).toContain('No agent "Wonder" on your canvas.');
      expect(updateScene).not.toHaveBeenCalled();
      expect(wires()).toEqual([]);
    } finally {
      elsewhereLinksStore.setState({ links: [], loaded: false });
      workspaceProjectsStore.setState({ projectOf: {} });
      terminalStatusStore.getState().remove("wonder");
    }
  });

  it("refuses a plain shell, which would run the message as a command", async () => {
    for (const agent of ["Shell", "sh"]) {
      const result = await call("batman", "link_agent", { agent });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("Shell is a plain terminal");
    }
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("refuses a Fleet and a Kanban board, which are not agents: their links are made elsewhere", async () => {
    for (const [agent, what] of [
      ["Chef", "a Fleet"],
      ["dummyplane://orchestrator/chef", "a Fleet"],
      ["board1", "a Kanban board"],
      ["dummyplane://kanban/board1", "a Kanban board"],
    ]) {
      const result = await call("batman", "link_agent", { agent });
      expect(result.isError, agent).toBe(true);
      expect(textOf(result), agent).toMatch(new RegExp(`^(Chef|board1) is ${what}, not an agent: link_agent links agents only\\.$`));
    }
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("refuses an unknown name with the agents of its canvas it could link to, by name and id, itself and the rest left out", async () => {
    const result = await call("batman", "link_agent", { agent: "Nobody" });
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toContain('No agent "Nobody" on your canvas.');
    for (const listed of ["Aquaman (aquaman)", "Cyborg (cyborg)", `Zorro (${ZED})`, "Twin (twin1)", "Twin (twin2)"]) expect(text).toContain(listed);
    // Not itself, not a shell, a Fleet, a board, nor an agent of another canvas.
    for (const left of ["Batman", "Shell", "Chef", "board1", "Wonder", "Wanda"]) expect(text).not.toContain(left);
    // One already linked is marked, not hidden.
    scene = withAgentLink(world, "batman", "cyborg");
    expect(textOf(await call("batman", "link_agent", { agent: "Nobody" }))).toContain("Cyborg (cyborg, linked)");
    // A link to a node that is gone is no name: the same list.
    expect(textOf(await call("batman", "link_agent", { agent: "dummyplane://terminal/ghost" }))).toContain("Aquaman (aquaman)");
    // Nor is a word that happens to be a property of every object.
    expect(textOf(await call("batman", "link_agent", { agent: "constructor" }))).toContain('No agent "constructor" on your canvas.');
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("asks which agent when none is named, with the same list", async () => {
    for (const args of [{}, { agent: "  " }, { agent: 42 }]) {
      const result = await call("batman", "link_agent", args);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain("Which agent (agent)?");
      expect(textOf(result)).toContain("Cyborg (cyborg)");
    }
  });

  it("refuses an ambiguous name, giving the ids to pick from, and links the one picked by its id", async () => {
    const result = await call("batman", "link_agent", { agent: "Twin" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Several agents are named "Twin": give one\'s id instead (Twin: twin1, Twin: twin2).');
    expect(updateScene).not.toHaveBeenCalled();
    expect(textOf(await call("batman", "link_agent", { agent: "twin2" }))).toContain("Linked to Twin");
    expect(wires().map(ends)).toEqual([["batman", "twin2"]]);
  });

  it("cuts the list of a canvas of many agents to a sane length, counting what it leaves out", async () => {
    const crew = Array.from({ length: 80 }, (_, i) => `crew${i}`);
    for (const id of crew) await terminal(id, `Crew Member Number ${id.slice(4)}`);
    scene = [...world, ...crew.map((id, i) => element("terminal", id, 10_000 + i * 1200))];
    try {
      const result = await call("batman", "link_agent", { agent: "Nobody" });
      expect(result.isError).toBe(true);
      const text = textOf(result);
      expect(text.length).toBeLessThan(2400);
      expect(text).toMatch(/, and \d+ more \(give an id or a dummyplane:\/\/ link\)\. Name one by/);
      // What is shown is a prefix of the alphabetical list: every entry whole, name and id.
      expect(text).toContain("Aquaman (aquaman)");
      expect(text).not.toContain("Crew Member Number 79 (crew79)");
    } finally {
      for (const id of crew) nodesStore.getState().close(id);
    }
  });

  it("writes to a canvas that is not on screen, as a message's wire is, and the two reach each other there", async () => {
    rememberScene("w2", [element("terminal", "wonder", 0), element("terminal", "wanda", 1200), element("terminal", "zorro2", 2400)], {} as never, {}, []);
    try {
      expect(textOf(await call("wonder", "link_agent", { agent: "Wanda" }))).toContain("Linked to Wanda");
      const stored = cachedElements("w2")!;
      const [wire, ...others] = stored.filter((e) => e.type === "arrow" && !e.isDeleted) as ExcalidrawArrowElement[];
      expect(others).toEqual([]);
      expect(ends(wire)).toEqual(["wonder", "wanda"]);
      expect(isTalkWire(wire)).toBe(true);
      // The canvas on screen is left alone.
      expect(scene).toBe(world);
      expect(updateScene).not.toHaveBeenCalled();
      expect(textOf(await call("wonder", "message_agent", { agent: "Wanda", text: "hi" }))).toContain("Sent to Wanda");
      expect(textOf(await call("wanda", "read_agent", { agent: "Wonder" }))).toBe("line 1\nline 2");
      // The same name on the canvas on screen is another canvas's.
      expect(textOf(await call("wonder", "link_agent", { agent: "Zorro" }))).toContain("Linked to Zorro");
      expect(cachedElements("w2")!.filter((e) => e.type === "arrow" && !e.isDeleted).map((e) => ends(e as ExcalidrawArrowElement))).toEqual([
        ["wonder", "wanda"],
        ["wonder", "zorro2"],
      ]);
    } finally {
      forgetScene("w2");
    }
  });

  it("refuses when the caller's canvas was never read: nothing to wire", async () => {
    await nodesStore.getState().create("lost", { workspaceId: "w3", kind: "terminal", payload: { title: "", name: "Lost", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    try {
      const result = await call("lost", "link_agent", { agent: "Wanda" });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe("Your workspace's canvas is not loaded: open it in dummyPlane, then try again.");
    } finally {
      nodesStore.getState().close("lost");
    }
  });

  it("refuses an agent whose terminal is not on the canvas, writing nothing", async () => {
    scene = world.filter((e) => e.id !== ZED);
    const result = await call("batman", "link_agent", { agent: "Zorro" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("The wire to Zorro could not be drawn: it is not on your canvas.");
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("points an agent at link_agent when it names one that is not linked", async () => {
    const refused = await call("batman", "message_agent", { agent: "Zorro", text: "hi" });
    expect(textOf(refused)).toContain("No agent is linked to you");
    expect(textOf(refused)).toContain("link_agent");
    scene = withAgentLink(world, "batman", "cyborg");
    expect(textOf(await call("batman", "read_agent", { agent: "Zorro" }))).toContain("link yourself to it first with link_agent");
  });

  it("takes the live agent when a closed one of the same name still has its record, kept for an undo", async () => {
    await terminal("zorro-old", "Zorro");
    scene = [...world, { ...element("terminal", "zorro-old", 12_000), isDeleted: true } as ExcalidrawElement];
    try {
      expect(textOf(await call("batman", "link_agent", { agent: "Zorro" }))).toContain("Linked to Zorro");
      expect(wires().map(ends)).toEqual([["batman", ZED]]);
      // Only the closed one left: nothing to wire, whatever it is named.
      scene = [...world.filter((e) => e.id !== ZED), { ...element("terminal", "zorro-old", 12_000), isDeleted: true } as ExcalidrawElement];
      updateScene.mockClear();
      for (const agent of ["zorro-old", "dummyplane://terminal/zorro-old"]) {
        expect(textOf(await call("batman", "link_agent", { agent }))).toBe("The wire to Zorro could not be drawn: it is not on your canvas.");
      }
      expect(updateScene).not.toHaveBeenCalled();
    } finally {
      nodesStore.getState().close("zorro-old");
    }
  });

  it("does not say it is linked to an agent closed since, whatever wire is left to it", async () => {
    scene = withAgentLink(world, "batman", ZED).map((e) => (e.id === ZED ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e));
    const result = await call("batman", "link_agent", { agent: ZED });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("The wire to Zorro could not be drawn: it is not on your canvas.");
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("is listed with its one argument, and linked_agents and message_agent send an agent to it", async () => {
    const list = (await answer({ callId: 1, nodeId: "batman", method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { properties: object; required: string[] } }[] };
    const spec = (name: string) => list.tools.find((tool) => tool.name === name)!;
    expect(Object.keys(spec("link_agent").inputSchema.properties)).toEqual(["agent"]);
    expect(spec("link_agent").inputSchema.required).toEqual(["agent"]);
    expect(spec("link_agent").description).toContain("dashed wire");
    expect(spec("linked_agents").description).toContain("link_agent");
    expect(spec("message_agent").description).toContain("link_agent");
  });

  it("is refused to a Fleet, which is no agent", async () => {
    expect(textOf(await call("chef", "link_agent", { agent: "Batman" }))).toBe("This tool is for agents.");
    expect(updateScene).not.toHaveBeenCalled();
  });
});

describe("a group: its agents reach each other, and link_agent takes it", () => {
  const frame = createGroupFrame(frameAround(nodes.slice(0, 4)), "Justice League", { role: "general", pantheon: "dc" });
  /** Batman, Cyborg, Aquaman and a plain shell in one group, no wire between them. */
  const grouped = [...nodes.map((e) => (["batman", "cyborg", "aquaman", "sh"].includes(e.id) ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e)), frame];
  const talkWires = () => scene.filter((e) => !e.isDeleted && isTalkWire(e)) as ExcalidrawArrowElement[];
  const joins = (wire: ExcalidrawArrowElement) => [wire.startBinding?.elementId, wire.endBinding?.elementId].sort();

  it("lists the other agents of the caller's group, relation group, and gives the group in a second part", async () => {
    scene = grouped;
    const result = await call("batman", "linked_agents");
    // Not the plain shell, which takes no instructions, nor the caller.
    expect(JSON.parse(textOf(result))).toEqual([
      { name: "Cyborg", id: "cyborg", state: "idle", relation: "group" },
      { name: "Aquaman", id: "aquaman", state: expect.any(String), relation: "group" },
    ]);
    const state = result.content[1].text;
    expect(state).toContain("Your group");
    const group = JSON.parse(state.slice(state.indexOf("{"))).group;
    expect(group).toMatchObject({ name: "Justice League", id: frame.id });
    expect(group.members.map((m: { id: string }) => m.id)).toEqual(["batman", "cyborg", "aquaman", "sh"]);
    expect(group.members[0]).toMatchObject({ kind: "terminal", name: "Batman", you: true });
  });

  it("leaves the answer as it was for an agent in no group with no board", async () => {
    const result = await call("batman", "linked_agents");
    expect(result.content).toHaveLength(1);
  });

  it("reaches a group's agent with message_agent, the first message drawing the talk wire", async () => {
    scene = grouped;
    const result = await call("batman", "message_agent", { agent: "Cyborg", text: "hello" });
    expect(result.isError).toBeUndefined();
    expect(notify).toHaveBeenCalledWith("cyborg", expect.stringContaining("hello"));
    expect(talkWires().map(joins)).toEqual([["batman", "cyborg"]]);
  });

  it("links the caller to each agent of a group named by its name or id, and tells each new one", async () => {
    scene = withAgentLink(grouped, "batman", "cyborg");
    terminalStatusStore.getState().set("aquaman", { state: "running" });
    try {
      const result = await call("batman", "link_agent", { agent: "justice league" });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('Linked to the agents of the group "Justice League": Aquaman; already linked: Cyborg');
      expect(talkWires().map(joins)).toEqual([["aquaman", "batman"]]);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith("aquaman", expect.stringContaining("Batman (batman) linked itself to you"));
      // By its id too; everyone linked already: nothing more is drawn.
      vi.mocked(notify).mockClear();
      expect(textOf(await call("batman", "link_agent", { agent: frame.id }))).toContain("already linked: Cyborg, Aquaman");
      expect(talkWires()).toHaveLength(1);
      expect(notify).not.toHaveBeenCalled();
    } finally {
      terminalStatusStore.getState().set("aquaman", { state: "stopped" });
    }
  });

  it("refuses a group with no other agent that takes instructions", async () => {
    const alone = createGroupFrame(frameAround([nodes[3]]), "Shells", { role: "general", pantheon: "dc" });
    scene = [...nodes.map((e) => (e.id === "sh" ? ({ ...e, frameId: alone.id } as ExcalidrawElement) : e)), alone];
    const result = await call("batman", "link_agent", { agent: "Shells" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("holds no other agent");
  });
});
