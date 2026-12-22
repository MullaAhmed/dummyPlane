// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { isClosedNode } from "@/agents/closedNode";
import { CLAUDE, PERMISSION, QUESTION_TABS } from "@/agents/dialogFixtures";
import { sceneAccess } from "@/agents/sceneAccess";
import { pulseWire } from "@/agents/talkWires";
import { addTerminal } from "@/agents/terminals";
import { isDeciderWire } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { buildSpawnSpec } from "@/nodes/terminal/launch";
import { ptySendText } from "@/ipc/pty";
import { sendChatLine } from "@/engine/chatSession";
import { whenReady } from "@/mission/ready";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { wakeFinished } from "@/agents/finishedStop";
import {
  autonomousOf,
  createDeciderHomeWatch,
  DECLINE_SETTLE_MS,
  handOver,
  heldLines,
  installDeciderWatch,
  installDeciderWires,
  isAutonomous,
  resetDeciders,
  RETRY_MS,
  syncDeciderWires,
} from "./decider";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn() }) }));
vi.mock("@/agents/terminals", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/terminals")>()), addTerminal: vi.fn() }));
vi.mock("@/agents/finishedStop", () => ({ wakeFinished: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/agents/sceneAccess", () => ({ sceneAccess: vi.fn(() => null) }));
vi.mock("@/agents/closedNode", () => ({ isClosedNode: vi.fn(() => false) }));
vi.mock("@/agents/talkWires", () => ({ pulseWire: vi.fn() }));
vi.mock("@/mission/ready", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/mission/ready")>()), whenReady: vi.fn() }));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/nodes/terminal/registry", () => ({
  freshText: vi.fn(() => ""),
  terminalText: vi.fn(() => ""),
  quietFor: vi.fn(() => Infinity),
  typedAgo: vi.fn(() => Infinity),
  touchedAgo: vi.fn(() => Infinity),
  relaunchTerminal: vi.fn(() => Promise.resolve()),
  isLiveInRust: vi.fn(() => false),
}));
vi.mock("@/engine/chatSession", () => ({ sendChatLine: vi.fn(() => Promise.resolve()) }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));

const create = (id: string, extra: Record<string, unknown> = {}, workspaceId = "w1") =>
  nodesStore.getState().create(id, {
    workspaceId,
    kind: "terminal",
    payload: { title: id, name: id, agent: "claude", cwd: `C:/${workspaceId}`, shell: "default", command: "", ...extra },
  } as never);

const activity = (id: string, state: AgentActivity["activity"]) =>
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity: state, since: 1 } } }));

/** The Deciders' sessions open: their processes run, as `whenReady` finds them. */
function open() {
  for (const [id, record] of Object.entries(nodesStore.getState().nodes)) {
    if (terminalOf(record)?.decider) terminalStatusStore.getState().set(id, { state: "running" });
  }
  return true;
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const stands = () => true;
const typed = () => vi.mocked(ptySendText).mock.calls;
/** The lines sent to a Decider that is a chat. */
const sent = () => vi.mocked(sendChatLine).mock.calls.map(([id, text, how]) => [id, text, how]);
let made = 0;

beforeAll(() => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
});

beforeEach(async () => {
  vi.useFakeTimers();
  resetDeciders();
  nodesStore.setState({ nodes: {} });
  agentActivityStore.setState({ activities: {}, under: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  made = 0;
  vi.mocked(addTerminal)
    .mockReset()
    .mockImplementation(async (workspaceId, payload) => {
      const id = `decider-${++made}`;
      await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload });
      return id;
    });
  vi.mocked(whenReady)
    .mockReset()
    .mockImplementation(async () => open());
  vi.mocked(freshText).mockReset().mockReturnValue(CLAUDE);
  vi.mocked(isClosedNode).mockReset().mockReturnValue(false);
  vi.mocked(ptySendText).mockClear();
  vi.mocked(sendChatLine).mockClear();
  vi.mocked(toast.warning).mockClear();
  await create("thor", { autonomous: true, accountId: "work" });
  await create("odin", { autonomous: true });
  await create("loki", { autonomous: true }, "w2");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

/** A Decider already on the canvas, running, at its prompt. */
async function existing(id = "old", workspaceId = "w1") {
  await create(id, { decider: true }, workspaceId);
  terminalStatusStore.getState().set(id, { state: "running" });
  activity(id, "idle");
}

describe("opening the Decider", () => {
  it("opens one Decider for two waits of a workspace, briefs it, then types both lines", async () => {
    handOver("thor", "Thor waits", stands);
    handOver("odin", "Odin waits", stands);
    await flush();

    expect(addTerminal).toHaveBeenCalledTimes(1);
    const [workspaceId, payload] = vi.mocked(addTerminal).mock.calls[0];
    expect(workspaceId).toBe("w1");
    expect(payload).toMatchObject({ decider: true, engine: { model: "claude-fable-5-2", effort: "max", mode: "asks" }, agent: "claude", cwd: "C:/w1", accountId: "work" });
    expect(sent()).toEqual([
      ["decider-1", expect.stringContaining("You are the Decider"), { by: "agent" }],
      ["decider-1", "[dummyPlane] Thor waits", { by: "agent" }],
      ["decider-1", "[dummyPlane] Odin waits", { by: "agent" }],
    ]);
    expect(heldLines("w1")).toEqual([]);
  });

  it("is a chat that asks, beside a terminal and a chat alike, on the account of the agent it answers for", async () => {
    await create("sif", { autonomous: true, engine: { threadId: "t-sif", model: "m" } }, "w3");
    for (const [beside, accountId] of [["thor", "work"], ["sif", undefined]] as const) {
      resetDeciders();
      vi.mocked(addTerminal).mockClear();
      handOver(beside, `${beside} waits`, stands);
      await flush();
      const payload = vi.mocked(addTerminal).mock.calls[0][1];
      // Its kit is the Decider's (`kitShapeOf`): it reads, writes nothing, and what would still ask is refused at once.
      expect(payload).toMatchObject({ decider: true, agent: "claude", engine: { model: "claude-fable-5-2", effort: "max", mode: "asks" } });
      expect(payload.accountId).toBe(accountId);
      expect(payload.permission).toBeUndefined();
      expect(payload.model).toBeUndefined();
    }
  });

  it("goes on as a terminal that asks nothing when it was opened as one before", () => {
    // Rust starts a Claude so marked with `--permission-mode dontAsk`, in both shapes of the launch.
    const spec = buildSpawnSpec({ title: "d", agent: "claude", cwd: "C:/w1", shell: "default", command: "", decider: true, permission: "ask" } as never, "new");
    expect(spec.claude?.decider).toBe(true);
    expect(spec.launch?.decider).toBe(true);
  });

  it("opens a Decider of its own for each workspace", async () => {
    handOver("thor", "Thor waits", stands);
    handOver("loki", "Loki waits", stands);
    await flush();

    expect(vi.mocked(addTerminal).mock.calls.map(([workspaceId, payload]) => [workspaceId, payload.cwd])).toEqual([
      ["w1", "C:/w1"],
      ["w2", "C:/w2"],
    ]);
    // Each a chat: its brief and its line are sent as another agent's words, never typed.
    expect(typed()).toEqual([]);
    expect(sent()).toContainEqual(["decider-1", "[dummyPlane] Thor waits", { by: "agent" }]);
    expect(sent()).toContainEqual(["decider-2", expect.stringContaining("You are the Decider"), { by: "agent" }]);
    expect(sent()).toContainEqual(["decider-2", "[dummyPlane] Loki waits", { by: "agent" }]);
    expect(sent()).toHaveLength(4);
  });

  it("types nothing into a question still on the Decider's screen, though its first answer reads as work", async () => {
    await existing();
    vi.mocked(freshText).mockReturnValue(QUESTION_TABS);
    handOver("thor", "Thor waits", stands);
    await flush();
    expect(typed()).toEqual([]);
    vi.mocked(freshText).mockReturnValue(CLAUDE);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(typed()).toEqual([["old", "[dummyPlane] Thor waits"]]);
  });

  it("reuses the Decider on the canvas, without briefing it again", async () => {
    await existing();
    handOver("thor", "Thor waits", stands);
    await flush();

    expect(addTerminal).not.toHaveBeenCalled();
    expect(typed()).toEqual([["old", "[dummyPlane] Thor waits"]]);
  });

  it("does not reuse a Decider the user closed", async () => {
    await existing();
    vi.mocked(isClosedNode).mockImplementation((id) => id === "old");
    handOver("thor", "Thor waits", stands);
    await flush();

    expect(addTerminal).toHaveBeenCalledTimes(1);
    expect(sent()).toContainEqual(["decider-1", "[dummyPlane] Thor waits", { by: "agent" }]);
    expect(typed().map(([id]) => id)).not.toContain("old");
  });

  it("drops the lines, hands their waits back to the user and warns when it cannot be opened", async () => {
    vi.mocked(addTerminal).mockResolvedValue(null);
    const back = vi.fn();
    handOver("thor", "Thor waits", stands, back);
    handOver("odin", "Odin waits", stands, back);
    await flush();

    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(2);
    expect(heldLines("w1")).toEqual([]);
    expect(typed()).toEqual([]);
  });

  it("opens the Decider in the group of the autonomous agents it answers for", async () => {
    const frame = { ...createGroupFrame({ x: 0, y: 0, width: 1400, height: 900 }, "Asgard", { role: "general", pantheon: "norse" }), id: "asgard" } as unknown as ExcalidrawElement;
    const thor = { ...createNodeElement("terminal", { x: 40, y: 40 }), id: "thor", frameId: "asgard" } as unknown as ExcalidrawElement;
    const odin = { ...createNodeElement("terminal", { x: 3000, y: 40 }), id: "odin" } as unknown as ExcalidrawElement;
    vi.mocked(sceneAccess).mockReturnValue({ elements: () => [frame, thor, odin], shown: false, write: vi.fn() } as never);
    try {
      handOver("odin", "Odin waits", stands);
      await flush();
      expect(vi.mocked(addTerminal).mock.calls[0][3]).toBe("asgard");
    } finally {
      vi.mocked(sceneAccess).mockReturnValue(null);
    }
  });

  it("wakes a Decider asleep (stopped once idle) for a wait, on its own conversation, and types the line once it runs", async () => {
    await create("old", { decider: true, stoppedIdle: true, sessionId: "s-old", launched: true });
    terminalStatusStore.getState().set("old", { state: "stopped" });
    vi.mocked(wakeFinished).mockImplementationOnce(async (id) => {
      terminalStatusStore.getState().set(id, { state: "running" });
      activity(id, "idle");
      return true;
    });
    handOver("thor", "Thor waits", stands);
    await flush();

    expect(wakeFinished).toHaveBeenCalledWith("old");
    expect(addTerminal).not.toHaveBeenCalled();
    expect(typed()).toEqual([["old", "[dummyPlane] Thor waits"]]);
  });
});

describe("delivering lines", () => {
  it("never sends a line whose wait ended while the Decider was opening", async () => {
    let ready = () => {};
    vi.mocked(sendChatLine).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          ready = resolve;
        }),
    );
    let waiting = true;
    handOver("thor", "Thor waits", () => waiting);
    handOver("odin", "Odin waits", stands);
    await flush();
    // Its brief only, under way.
    expect(sent()).toHaveLength(1);

    waiting = false;
    ready();
    await flush();
    expect(sent()).toEqual([
      ["decider-1", expect.stringContaining("You are the Decider"), { by: "agent" }],
      ["decider-1", "[dummyPlane] Odin waits", { by: "agent" }],
    ]);
  });

  it("holds lines while the Decider waits on a dialog of its own, then types them", async () => {
    await existing();
    activity("old", "waiting");
    vi.mocked(freshText).mockReturnValue(`${PERMISSION}\n${CLAUDE}`);
    handOver("thor", "Thor waits", stands);
    handOver("odin", "Odin waits", stands);
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3);
    expect(typed()).toEqual([]);
    expect(heldLines("w1")).toEqual(["Thor waits", "Odin waits"]);

    activity("old", "idle");
    vi.mocked(freshText).mockReturnValue(CLAUDE);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(typed()).toEqual([
      ["old", "[dummyPlane] Thor waits"],
      ["old", "[dummyPlane] Odin waits"],
    ]);
    expect(heldLines("w1")).toEqual([]);
  });
});

describe("who is autonomous", () => {
  it("is an agent switched on, never a shell, a Decider nor a mission's Manager", async () => {
    await create("sif", { autonomous: true, agent: "codex" });
    await create("shell", { autonomous: true, agent: "shell" });
    await create("decider", { autonomous: true, decider: true });
    await create("boss", { autonomous: true, role: "manager", fleet: "chef" });
    await create("hela");

    expect(["thor", "sif"].filter(isAutonomous)).toEqual(["thor", "sif"]);
    expect(["shell", "decider", "boss", "hela", "nobody"].filter(isAutonomous)).toEqual([]);
  });

  it("gives a Decider the autonomous agents of its own workspace only", async () => {
    await existing();
    await create("hela");
    expect(autonomousOf("old").map((a) => a.nodeId)).toEqual(["thor", "odin"]);
    expect(autonomousOf("thor")).toEqual([]);
  });
});

describe("the Decider's wires", () => {
  /** w1's scene, stored (not on screen): what the wires are drawn in. */
  let scene: readonly ExcalidrawElement[] = [];
  const write = vi.fn((elements: readonly ExcalidrawElement[]) => void (scene = elements));
  const terminal = (id: string, x: number) => ({ ...createNodeElement("terminal", { x, y: 0 }), id }) as unknown as ExcalidrawElement;
  /** Each live Decider's wire, as [its start, its end]. */
  const wires = () =>
    scene
      .filter((e) => !e.isDeleted && isDeciderWire(e))
      .map((e) => [(e as ExcalidrawArrowElement).startBinding?.elementId, (e as ExcalidrawArrowElement).endBinding?.elementId]);

  beforeEach(() => {
    scene = [terminal("old", 1200), terminal("thor", 0), terminal("odin", 2400)];
    write.mockClear();
    vi.mocked(pulseWire).mockClear();
    vi.mocked(sceneAccess).mockImplementation((workspaceId) => (workspaceId === "w1" ? { shown: false, elements: () => scene, write } : null));
  });

  afterEach(() => {
    vi.mocked(sceneAccess).mockReset().mockReturnValue(null);
  });

  it("joins the Decider to each autonomous agent of its canvas, once", async () => {
    await existing();
    syncDeciderWires("w1");
    expect(wires()).toEqual([
      ["old", "thor"],
      ["old", "odin"],
    ]);
    syncDeciderWires("w1");
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("draws none before a Decider is on the canvas", () => {
    syncDeciderWires("w1");
    expect(write).not.toHaveBeenCalled();
  });

  it("follows the Autonomous switch at once: a wire for an agent switched on, none left for one switched off", async () => {
    await existing();
    nodesStore.getState().update("odin", { autonomous: undefined });
    const off = installDeciderWires();
    try {
      expect(wires()).toEqual([["old", "thor"]]);
      nodesStore.getState().update("odin", { autonomous: true });
      expect(wires()).toEqual([
        ["old", "thor"],
        ["old", "odin"],
      ]);
      nodesStore.getState().update("thor", { autonomous: undefined });
      expect(wires()).toEqual([["old", "odin"]]);
      // A change that moves neither switch writes nothing.
      write.mockClear();
      nodesStore.getState().update("thor", { title: "Thor 2" });
      expect(write).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  it("lights the wire of each agent whose wait it types into the Decider", async () => {
    await existing();
    handOver("thor", "Thor waits", stands);
    await flush();
    expect(typed()).toEqual([["old", "[dummyPlane] Thor waits"]]);
    expect(pulseWire).toHaveBeenCalledWith("thor", "old");
    expect(wires()).toContainEqual(["old", "thor"]);
  });
});

describe("the Decider follows its agents' group", () => {
  let scene: ExcalidrawElement[] = [];
  let version = 0;
  const rest = { selectedElementsAreBeingDragged: false, selectedElementIds: {}, isResizing: false, isRotating: false, newElement: null, editingFrame: null };
  const dragging = { ...rest, selectedElementsAreBeingDragged: true, selectedElementIds: { old: true } };
  let gesture: typeof rest = rest;
  const updateScene = vi.fn((next: { elements: ExcalidrawElement[]; captureUpdate: string }) => void (scene = next.elements));
  const group = (id: string, x: number) => ({ ...createGroupFrame({ x, y: -100, width: 1600, height: 1000 }, id, { role: "general", pantheon: "norse" }), id }) as unknown as ExcalidrawElement;
  const terminal = (id: string, x: number) => ({ ...createNodeElement("terminal", { x, y: 0 }), id }) as unknown as ExcalidrawElement;
  const move = (id: string, frameId: string | null) => void (scene = scene.map((e) => (e.id === id ? { ...e, frameId } : e)));
  const frameOf = (id: string) => scene.find((e) => e.id === id)!.frameId;
  let watch: ReturnType<typeof createDeciderHomeWatch>;

  /** The canvas tells the watch of a change, then a frame passes. */
  const change = async (now = rest) => {
    gesture = now;
    watch(scene, now as never, ++version);
    await vi.advanceTimersByTimeAsync(20);
  };
  /** The user drags the Decider into `frameId` (null: out of its group) and lets go. */
  const drag = async (frameId: string | null) => {
    await change(dragging);
    move("old", frameId);
    await change();
  };

  beforeEach(async () => {
    await existing();
    scene = [group("asgard", 0), group("vanir", 4000), terminal("thor", 40), terminal("old", 9000)];
    version = 0;
    updateScene.mockClear();
    canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => scene, getAppState: () => gesture, updateScene } as never });
    vi.mocked(sceneAccess).mockImplementation(() => ({ shown: true, elements: () => scene, write: vi.fn() }));
    watch = createDeciderHomeWatch("w1");
    await change();
  });

  afterEach(() => {
    canvasStore.setState({ api: null });
    vi.mocked(sceneAccess).mockReset().mockReturnValue(null);
  });

  it("joins the group its agent gets later, and the one the agent moves to, with no undo entry", async () => {
    expect(updateScene).not.toHaveBeenCalled();
    move("thor", "asgard");
    await change();
    expect(frameOf("old")).toBe("asgard");
    move("thor", "vanir");
    await change();
    expect(frameOf("old")).toBe("vanir");
    expect(updateScene.mock.calls.map(([next]) => next.captureUpdate)).toEqual(["n", "n"]);
  });

  it("does not move while a drag goes on", async () => {
    move("thor", "asgard");
    await change({ ...rest, selectedElementsAreBeingDragged: true, selectedElementIds: { thor: true } });
    expect(updateScene).not.toHaveBeenCalled();
    await change();
    expect(frameOf("old")).toBe("asgard");
  });

  it("stays out of the group the user dragged it out of", async () => {
    move("thor", "asgard");
    await change();
    await drag(null);
    move("thor", "vanir");
    await change();
    expect(frameOf("old")).toBeNull();
  });

  it("stays in the group the user dragged it into", async () => {
    await drag("vanir");
    move("thor", "asgard");
    await change();
    expect(frameOf("old")).toBe("vanir");
  });

  it("follows again once the drag is undone", async () => {
    move("thor", "asgard");
    await change();
    await drag(null);
    move("old", "asgard");
    await change();
    move("thor", "vanir");
    await change();
    expect(frameOf("old")).toBe("vanir");
  });

  it("takes a drag of its whole group for no placing of the user's", async () => {
    move("thor", "asgard");
    await change();
    await change({ ...dragging, selectedElementIds: { old: true, asgard: true } });
    await change();
    move("thor", "vanir");
    await change();
    expect(frameOf("old")).toBe("vanir");
  });
});

describe("handing waits back to the user", () => {
  let off = () => {};
  beforeEach(async () => {
    off = installDeciderWatch();
    await existing();
  });
  afterEach(() => off());

  /** A wait typed into the Decider "old", standing while `standing()` says so. */
  async function given(standing: () => boolean = stands) {
    const back = vi.fn();
    handOver("thor", "Thor waits", standing, back);
    await flush();
    expect(typed()).toEqual([["old", "[dummyPlane] Thor waits"]]);
    return back;
  }

  it("waits on a Decider chat's request, which is refused at once, and hands back only what it leaves when it rests", async () => {
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await create("thor", { autonomous: true });
    await create("chat", { decider: true, engine: { threadId: "t-d", model: "m", mode: "asks" } });
    activity("chat", "idle");
    const back = vi.fn();
    handOver("thor", "Thor waits", stands, back);
    await flush();
    expect(sent()).toEqual([["chat", "[dummyPlane] Thor waits", { by: "agent" }]]);
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, chat: { activity: "waiting", since: 2 } } }));
    expect(back).not.toHaveBeenCalled();
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, chat: { activity: "idle", since: 3 } } }));
    await vi.advanceTimersByTimeAsync(DECLINE_SETTLE_MS);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("hands a wait back once the Decider rests DECLINE_SETTLE_MS with it standing: it ended its turn without answering", async () => {
    const back = await given();
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, old: { activity: "working", since: 2 } } }));
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, old: { activity: "idle", since: 3 } } }));
    await vi.advanceTimersByTimeAsync(DECLINE_SETTLE_MS - 1);
    expect(back).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("hands nothing back when the Decider answered it, nor for a rest it resumes from", async () => {
    let waiting = true;
    const back = await given(() => waiting);
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, old: { activity: "idle", since: 3 } } }));
    await vi.advanceTimersByTimeAsync(DECLINE_SETTLE_MS - 1);
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, old: { activity: "working", since: 4 } } }));
    await vi.advanceTimersByTimeAsync(DECLINE_SETTLE_MS);
    waiting = false;
    agentActivityStore.setState((s) => ({ activities: { ...s.activities, old: { activity: "idle", since: 5 } } }));
    await vi.advanceTimersByTimeAsync(DECLINE_SETTLE_MS);
    expect(back).not.toHaveBeenCalled();
  });

  it("hands it back at once when the Decider waits on a dialog of its own, or stops", async () => {
    const back = await given();
    activity("old", "waiting");
    expect(back).toHaveBeenCalledTimes(1);

    const second = vi.fn();
    activity("old", "idle");
    handOver("odin", "Odin waits", stands, second);
    await flush();
    agentActivityStore.getState().remove("old");
    expect(second).toHaveBeenCalledTimes(1);
  });
});
