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
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { ptySendText } from "@/ipc/pty";
import { whenReady } from "@/mission/ready";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { wakeFinished } from "@/agents/finishedStop";
import { autonomousOf, DECLINE_SETTLE_MS, handOver, heldLines, installDeciderWatch, installDeciderWires, isAutonomous, resetDeciders, RETRY_MS, syncDeciderWires } from "./decider";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn() }) }));
vi.mock("@/agents/terminals", () => ({ addTerminal: vi.fn() }));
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
vi.mock("@excalidraw/excalidraw", () => ({}));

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
    expect(payload).toMatchObject({ decider: true, model: "claude-fable-5-2", effort: "max", permission: "ask", agent: "claude", cwd: "C:/w1", accountId: "work" });
    expect(typed()).toEqual([
      ["decider-1", expect.stringContaining("You are the Decider")],
      ["decider-1", "[dummyPlane] Thor waits"],
      ["decider-1", "[dummyPlane] Odin waits"],
    ]);
    expect(heldLines("w1")).toEqual([]);
  });

  it("opens a Decider of its own for each workspace", async () => {
    handOver("thor", "Thor waits", stands);
    handOver("loki", "Loki waits", stands);
    await flush();

    expect(vi.mocked(addTerminal).mock.calls.map(([workspaceId, payload]) => [workspaceId, payload.cwd])).toEqual([
      ["w1", "C:/w1"],
      ["w2", "C:/w2"],
    ]);
    expect(typed()).toContainEqual(["decider-1", "[dummyPlane] Thor waits"]);
    expect(typed()).toContainEqual(["decider-2", "[dummyPlane] Loki waits"]);
    expect(typed()).toHaveLength(4);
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
    expect(typed()).toContainEqual(["decider-1", "[dummyPlane] Thor waits"]);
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
  it("never types a line whose wait ended while the Decider was opening", async () => {
    let ready = () => {};
    vi.mocked(whenReady).mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          ready = () => resolve(open());
        }),
    );
    let waiting = true;
    handOver("thor", "Thor waits", () => waiting);
    handOver("odin", "Odin waits", stands);
    await flush();
    expect(typed()).toEqual([]);

    waiting = false;
    ready();
    await flush();
    expect(typed()).toEqual([
      ["decider-1", expect.stringContaining("You are the Decider")],
      ["decider-1", "[dummyPlane] Odin waits"],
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
