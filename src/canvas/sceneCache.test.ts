// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { flushAll } from "@/lib/flush";
import { nodesStore } from "@/store/nodes";
import { cachedElements, editStoredScene, forgetScene, keepScene, loadScene, rememberScene } from "./sceneCache";

const toasts = vi.hoisted(() => ({ error: vi.fn(), dismiss: vi.fn() }));
vi.mock("@/lib/errorToast", () => ({ toastError: toasts.error }));
vi.mock("sonner", () => ({ toast: { dismiss: toasts.dismiss } }));

afterEach(() => {
  forgetScene("w1");
  clearMocks();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("reads a scene once while the first read is still pending", async () => {
  const reads = vi.fn();
  mockIPC((cmd) => {
    if (cmd === "load_workspace") {
      reads();
      return { nodes: [], files: [], elementsJson: null, appStateJson: null };
    }
  });
  const [a, b] = await Promise.all([loadScene("w1"), loadScene("w1")]);
  expect(a).toBe(b);
  expect(reads).toHaveBeenCalledTimes(1);
});

it("elbows the wires saved curved, before Excalidraw restores them", async () => {
  const box = (id: string, x: number, kind: string) => ({ id, type: "embeddable", x, y: 0, width: 400, height: 300, angle: 0, isDeleted: false, version: 1, customData: { kind } });
  const curved = {
    id: "w",
    type: "arrow",
    x: 408,
    y: 150,
    width: 384,
    height: 46,
    points: [[0, 0], [192, -46], [384, 0]],
    roundness: { type: 2 },
    elbowed: false,
    strokeColor: "#C2603F",
    version: 1,
    isDeleted: false,
    startBinding: { elementId: "chef", focus: 0, gap: 8 },
    endBinding: { elementId: "batman", focus: 0, gap: 8 },
    customData: { dummyplane: { kind: "wire" } },
  };
  const elementsJson = JSON.stringify([box("chef", 0, "fleet"), box("batman", 800, "terminal"), curved]);
  mockIPC((cmd) => (cmd === "load_workspace" ? { nodes: [], files: [], elementsJson, appStateJson: null } : undefined));
  const { initialData } = await loadScene("w1");
  const wire = initialData.elements?.find((e) => e.id === "w");
  expect(wire).toMatchObject({
    elbowed: true,
    roundness: null,
    startBinding: { elementId: "chef", fixedPoint: [1 + 5 / 400, 0.5001] },
    endBinding: { elementId: "batman", fixedPoint: [-5 / 400, 0.5001] },
  });
});

it("drops the stored nodes of subagents, which ended with their session, and still elbows the wires", async () => {
  const box = (id: string, x: number, kind: string) => ({ id, type: "embeddable", x, y: 0, width: 400, height: 300, angle: 0, isDeleted: false, version: 1, customData: { kind } });
  const wire = {
    id: "w",
    type: "arrow",
    x: 408,
    y: 150,
    width: 384,
    height: 0,
    points: [[0, 0], [384, 0]],
    roundness: { type: 2 },
    elbowed: false,
    strokeColor: "#C2603F",
    version: 1,
    isDeleted: false,
    startBinding: { elementId: "chef", focus: 0, gap: 8 },
    endBinding: { elementId: "batman", focus: 0, gap: 8 },
    customData: { dummyplane: { kind: "wire" } },
  };
  const elementsJson = JSON.stringify([box("chef", 0, "fleet"), box("batman", 800, "terminal"), box("sub", 800, "subagent"), wire]);
  mockIPC((cmd) => (cmd === "load_workspace" ? { nodes: [], files: [], elementsJson, appStateJson: null } : undefined));
  const { initialData } = await loadScene("w1");
  expect(initialData.elements?.map((e) => e.id)).toEqual(["chef", "batman", "w"]);
  expect(initialData.elements?.find((e) => e.id === "w")).toMatchObject({ elbowed: true });
});

describe("a stored scene being edited (review)", () => {
  const terminal = (id: string, isDeleted = false) => ({ id, type: "embeddable", isDeleted, frameId: null, customData: { kind: "terminal" } });
  const payload = { title: "", name: "", agent: "shell" as const, cwd: "C:/", shell: "default" as const, command: "" };

  it("keeps the row of a node whose element is still to come: the save purges what it does not list", async () => {
    const saved: { nodeIds: string[] }[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "save_scene") saved.push(args as { nodeIds: string[] });
    });
    nodesStore.setState({ nodes: { old: { workspaceId: "w1", kind: "terminal", payload }, gone: { workspaceId: "w1", kind: "terminal", payload }, coming: { workspaceId: "w1", kind: "terminal", payload }, other: { workspaceId: "w2", kind: "terminal", payload } } });
    rememberScene("w1", [] as never, {} as never, {}, []);
    editStoredScene("w1", [terminal("old"), terminal("gone", true)] as never);
    await flushAll();
    expect(saved[0].nodeIds.sort()).toEqual(["coming", "old"]);
    nodesStore.setState({ nodes: {} });
  });

  it("saves one at a time, the last one last: a late older save would purge a newer node", async () => {
    nodesStore.setState({ nodes: {} });
    const sent: string[][] = [];
    const release: (() => void)[] = [];
    mockIPC((cmd, args) => {
      if (cmd !== "save_scene") return undefined;
      sent.push((args as { nodeIds: string[] }).nodeIds);
      return new Promise<void>((resolve) => release.push(resolve));
    });
    rememberScene("w1", [] as never, {} as never, {}, []);
    editStoredScene("w1", [terminal("a")] as never);
    editStoredScene("w1", [terminal("a"), terminal("b")] as never);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([["a"]]);
    release[0]();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual([["a"], ["a", "b"]]);
    release[1]();
    await flushAll();
  });

  it("is saved again by itself when the database refused it, under the notice of every such save, with the cards made since", async () => {
    vi.useFakeTimers();
    nodesStore.setState({ nodes: {} });
    const saved: { elementsJson: string; nodeIds: string[] }[] = [];
    let full = true;
    mockIPC((cmd, args) => {
      if (cmd !== "save_scene") return undefined;
      if (full) throw new Error("database or disk is full");
      saved.push(args as (typeof saved)[number]);
      return undefined;
    });
    rememberScene("w1", [] as never, {} as never, {}, []);
    editStoredScene("w1", [terminal("a")] as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(toasts.error).toHaveBeenCalledTimes(1);
    expect(toasts.error.mock.calls[0][1]).toMatchObject({ id: "save-failed" });
    nodesStore.setState({ nodes: { since: { workspaceId: "w1", kind: "terminal", payload } } });
    full = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(saved.map(({ elementsJson, nodeIds }) => [(JSON.parse(elementsJson) as { id: string }[]).map(({ id }) => id), nodeIds])).toEqual([[["a"], ["a", "since"]]]);
    expect(toasts.dismiss).toHaveBeenCalledWith("save-failed");
    nodesStore.setState({ nodes: {} });
  });

  it("waits no more once its workspace is deleted: the notice goes, and nothing is tried again", async () => {
    vi.useFakeTimers();
    nodesStore.setState({ nodes: {} });
    const tries = vi.fn(() => {
      throw new Error("FOREIGN KEY constraint failed");
    });
    mockIPC((cmd) => (cmd === "save_scene" ? tries() : undefined));
    rememberScene("w1", [] as never, {} as never, {}, []);
    editStoredScene("w1", [terminal("a")] as never);
    await vi.advanceTimersByTimeAsync(0);
    expect(tries).toHaveBeenCalledTimes(1);
    forgetScene("w1");
    expect(toasts.dismiss).toHaveBeenCalledWith("save-failed");
    // Nor a last save of the canvas that was on screen, given as it is taken down (Canvas.tsx).
    await keepScene("w1", "[]", "{}", []);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tries).toHaveBeenCalledTimes(1);
  });

  it("is waited for when the window closes", async () => {
    nodesStore.setState({ nodes: {} });
    let done = false;
    let finish: () => void = () => undefined;
    mockIPC((cmd) => {
      if (cmd === "save_scene") return new Promise<void>((resolve) => (finish = resolve));
      return undefined;
    });
    rememberScene("w1", [] as never, {} as never, {}, []);
    editStoredScene("w1", [terminal("a")] as never);
    const closing = flushAll().then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    finish();
    await closing;
    expect(done).toBe(true);
  });
});

it("forgets the read of a workspace deleted while it ran: neither its scene nor its nodes come back", async () => {
  let answer = (_: unknown) => {};
  mockIPC((cmd) => {
    if (cmd === "load_workspace") return new Promise((resolve) => (answer = resolve));
  });
  const read = loadScene("gone");
  // Deleted meanwhile (`forgetWorkspaces`): its nodes and its scene are dropped.
  nodesStore.getState().forgetWorkspace("gone");
  forgetScene("gone");
  answer({ nodes: [{ id: "ghost", kind: "terminal", payloadJson: JSON.stringify({ title: "T", name: "Storm", agent: "shell", cwd: "C:/code", shell: "default", command: "" }) }], files: [], elementsJson: "[]", appStateJson: null });
  await read;
  expect(nodesStore.getState().nodes.ghost).toBeUndefined();
  expect(cachedElements("gone")).toBeUndefined();
});

it("reads a canvas opened again anew, though the read of it as it closed is still under way", async () => {
  const answers: ((data: unknown) => void)[] = [];
  mockIPC((cmd) => {
    if (cmd === "load_workspace") return new Promise((resolve) => answers.push(resolve));
  });
  const stale = loadScene("again");
  forgetScene("again");
  const fresh = loadScene("again");
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  const data = { nodes: [], files: [], elementsJson: JSON.stringify([{ id: "drawn", type: "rectangle", x: 0, y: 0, width: 5, height: 5, isDeleted: false }]), appStateJson: null };
  answers[0](data);
  answers[1](data);
  expect((await stale).initialData.elements).toEqual([]);
  // An empty scene here would be saved over the real one, and purge its nodes.
  expect((await fresh).initialData.elements?.map((e) => e.id)).toEqual(["drawn"]);
  forgetScene("again");
});

it("is the one place a scene is saved from: a save beside it could be followed by an older one tried again", () => {
  const src = join(import.meta.dirname, "..");
  const writers = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.tsx?$/.test(file.name) && !/\.test\.tsx?$/.test(file.name))
    .map((file) => join(file.parentPath, file.name))
    .filter((path) => /import \{[^}]*\bsaveScene\b[^}]*\} from "(@\/ipc\/db|\.+\/(ipc\/)?db)"/.test(readFileSync(path, "utf8")));
  expect(writers.map((path) => path.slice(src.length + 1).replaceAll("\\", "/"))).toEqual(["canvas/sceneCache.ts"]);
});
