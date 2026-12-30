import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { FETCHED_BY_MS } from "@/agents/engineModels";
import type { EngineInfo } from "@/ipc/engine";
import type { EngineConnection, EngineStream } from "./connection";

const mocks = vi.hoisted(() => ({ engineChatKit: vi.fn(), engineSweepKits: vi.fn(), engineWriteKit: vi.fn(), engineTurnKit: vi.fn(), engineStart: vi.fn(), engineGet: vi.fn(), connectEngine: vi.fn() }));
vi.mock("@/ipc/engine", () => ({ engineStart: mocks.engineStart, engineGet: mocks.engineGet, engineChatKit: mocks.engineChatKit, engineSweepKits: mocks.engineSweepKits, engineWriteKit: mocks.engineWriteKit, engineTurnKit: mocks.engineTurnKit }));
vi.mock("./client", () => ({ connectEngine: mocks.connectEngine }));

type EngineModule = typeof import("./engine");
/** The module keeps its connection in module state: each test gets a fresh copy of it. */
let engine: EngineModule;

const INFO: EngineInfo = {
  url: "http://127.0.0.1:4100",
  token: "token-1",
  bridge: {
    command: "C:/app/dummyplane-mcp-bridge.exe",
    args: ["--quiet"],
    env: [
      { name: "DUMMYPLANE_MCP_URL", value: "http://127.0.0.1:9000/mcp" },
      { name: "DUMMYPLANE_MCP_KEY", value: "key-1" },
    ],
  },
  allowSettingsPath: "C:/Users/me/AppData/allow.json",
  defaultPromptPath: "C:/Users/me/AppData/prompt.md",
  kits: [],
};

/** The same engine started again: a new port, token and key. */
const RESTARTED: EngineInfo = {
  ...INFO,
  url: "http://127.0.0.1:4200",
  token: "token-2",
  bridge: { ...INFO.bridge, env: [INFO.bridge.env[0], { name: "DUMMYPLANE_MCP_KEY", value: "key-2" }] },
};

class FakeConnection implements EngineConnection {
  closed = false;
  readonly calls: { tag: string; payload: unknown }[] = [];
  readonly streams: { tag: string; payload: unknown; cancel: Mock<() => void> }[] = [];
  readonly close = vi.fn(() => {
    this.closed = true;
  });
  private readonly listeners: ((reason: string) => void)[] = [];
  /** What each call answers; a call not listed resolves with nothing. */
  answers = new Map<string, (payload: unknown) => Promise<unknown>>();
  /** What `orchestration.subscribeShell` delivers, one item at a time, after the stream came back to its caller. */
  shell: unknown[] = [];
  /** Ends the shell stream with a failure instead of a clean end. */
  shellFailure: Error | null = null;

  call<T = unknown>(tag: string, payload: unknown): Promise<T> {
    this.calls.push({ tag, payload });
    const answer = this.answers.get(tag);
    return (answer ? answer(payload) : Promise.resolve(undefined)) as Promise<T>;
  }

  stream(tag: string, payload: unknown, onValue: (value: unknown) => void): EngineStream {
    let finish: () => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const done = new Promise<void>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const cancel = vi.fn(() => finish());
    this.streams.push({ tag, payload, cancel });
    // As the socket does: the items come after `stream()` returned, never inside it.
    queueMicrotask(() => {
      for (const item of this.shell) onValue(item);
      if (this.shellFailure) fail(this.shellFailure);
    });
    return { done, cancel };
  }

  onClose(listener: (reason: string) => void): () => void {
    this.listeners.push(listener);
    return () => undefined;
  }

  fireClose(reason = "gone"): void {
    this.closed = true;
    for (const listener of this.listeners) listener(reason);
  }
}

const shellOf = (...projects: { id: string; workspaceRoot: string }[]) => ({ kind: "snapshot", snapshot: { projects } });

beforeEach(async () => {
  vi.resetModules();
  mocks.engineStart.mockReset();
  mocks.engineGet.mockReset();
  mocks.connectEngine.mockReset();
  mocks.engineChatKit.mockReset();
  mocks.engineSweepKits.mockReset().mockResolvedValue([]);
  mocks.engineWriteKit.mockReset();
  engine = await import("./engine");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("engineSettings", () => {
  it("is exactly the settings dummyPlane asks of the engine", () => {
    expect(engine.engineSettings(INFO)).toStrictEqual({
      patch: {
        continueThreadsAfterServerUpdate: false,
        threadGroupsEnabled: true,
        promptSuggestionsEnabled: false,
        enableAgentBrowserAccess: false,
        agentFeedback: { mode: "off" },
        worktreeCleanup: { mode: "off" },
        defaultRuntimeMode: "approval-required",
        // Commit, pull request and branch texts on the person's Claude, not the engine's default Codex model.
        textGenerationModelSelection: { instanceId: "claudeAgent", model: "claude-haiku-5-5" },
        mcpServers: {
          dummyplane: {
            enabled: true,
            transport: {
              type: "stdio",
              command: "C:/app/dummyplane-mcp-bridge.exe",
              args: ["--quiet"],
              env: [
                { name: "DUMMYPLANE_MCP_URL", value: "http://127.0.0.1:9000/mcp" },
                { name: "DUMMYPLANE_MCP_KEY", value: "key-1", sensitive: true },
              ],
            },
          },
        },
      },
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: "claudeAgent",
        instance: { driver: "claudeAgent", config: { launchArgs: "--settings C:/Users/me/AppData/allow.json --append-system-prompt-file C:/Users/me/AppData/prompt.md" } },
      },
    });
  });

  it("marks only the bridge's key sensitive", () => {
    const info = { ...INFO, bridge: { ...INFO.bridge, env: [...INFO.bridge.env, { name: "OTHER", value: "x" }, { name: "DUMMYPLANE_MCP_KEY_2", value: "y" }] } };
    const env = engine.engineSettings(info).patch.mcpServers.dummyplane.transport.env;
    expect(env.filter((entry) => "sensitive" in entry).map((entry) => entry.name)).toEqual(["DUMMYPLANE_MCP_KEY"]);
  });

  it("quotes the settings path in single quotes when it has a space", () => {
    const launchArgs = (path: string) => engine.engineSettings({ ...INFO, allowSettingsPath: path }).providerInstanceMutation.instance.config.launchArgs;
    const told = " --append-system-prompt-file C:/Users/me/AppData/prompt.md";
    expect(launchArgs("C:\\Users\\Ahmed Mulla\\allow.json")).toBe(`--settings 'C:\\Users\\Ahmed Mulla\\allow.json'${told}`);
    expect(launchArgs("C:\\Users\\o'brien\\my dir\\allow.json")).toBe(`--settings "C:\\\\Users\\\\o'brien\\\\my dir\\\\allow.json"${told}`);
  });
});

describe("launchArg", () => {
  it("leaves a path with nothing to split on as it is, backslashes included", () => {
    expect(engine.launchArg("/home/me/allow.json")).toBe("/home/me/allow.json");
    expect(engine.launchArg("C:\\Users\\me\\allow.json")).toBe("C:\\Users\\me\\allow.json");
  });

  it("quotes a path with a space in single quotes, which escape nothing", () => {
    expect(engine.launchArg("C:\\Program Files\\dummyPlane\\allow.json")).toBe("'C:\\Program Files\\dummyPlane\\allow.json'");
    expect(engine.launchArg("/tmp/a\tb")).toBe("'/tmp/a\tb'");
  });

  it("quotes a path with a double quote in single quotes too", () => {
    expect(engine.launchArg('/tmp/a"b')).toBe(`'/tmp/a"b'`);
  });

  it("uses double quotes, escaping what they would read, when the path also holds a single quote", () => {
    expect(engine.launchArg("/tmp/it's here")).toBe(`"/tmp/it's here"`);
    expect(engine.launchArg(`/tmp/a "b" 'c'`)).toBe(`"/tmp/a \\"b\\" 'c'"`);
    expect(engine.launchArg("C:\\o'brien\\$HOME `x`")).toBe("\"C:\\\\o'brien\\\\\\$HOME \\`x\\`\"");
  });

  it("makes an empty argument one empty word", () => {
    expect(engine.launchArg("")).toBe("''");
  });
});

describe("folderKey and sameFolder", () => {
  it("writes slashes one way, drops trailing ones and trims", () => {
    expect(engine.folderKey("C:\\Work\\App\\", false)).toBe("C:/Work/App");
    expect(engine.folderKey("/work/app///", false)).toBe("/work/app");
    expect(engine.folderKey("  /work/app  ", false)).toBe("/work/app");
  });

  it("keeps the case off Windows and drops it on Windows", () => {
    expect(engine.folderKey("C:\\Work\\App", false)).toBe("C:/Work/App");
    expect(engine.folderKey("C:\\Work\\App", true)).toBe("c:/work/app");
  });

  it("reads a folder written either way as the same one", () => {
    expect(engine.sameFolder("C:\\Work\\App\\", "C:/Work/App", false)).toBe(true);
    expect(engine.sameFolder("C:\\Work\\App", "c:/work/app/", true)).toBe(true);
    expect(engine.sameFolder("C:\\Work\\App", "c:/work/app/", false)).toBe(false);
    expect(engine.sameFolder("/work/app", "/work/app2", true)).toBe(false);
    expect(engine.sameFolder("/work/app", "/work/other", false)).toBe(false);
  });

  it("asks the browser which system it is on when not told", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
    expect(engine.folderKey("C:\\Work\\App")).toBe("c:/work/app");
    expect(engine.sameFolder("C:\\Work\\App", "c:/WORK/app")).toBe(true);
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)" });
    expect(engine.folderKey("/Work/App")).toBe("/Work/App");
    expect(engine.sameFolder("/Work/App", "/work/app")).toBe(false);
  });
});

describe("projectIn", () => {
  const snapshot = shellOf({ id: "p1", workspaceRoot: "C:\\Work\\App" }, { id: "p2", workspaceRoot: "D:/other" });

  it("finds the project of a folder in the stream's snapshot item", () => {
    expect(engine.projectIn(snapshot, "C:/Work/App/", true)).toBe("p1");
    expect(engine.projectIn(snapshot, "d:\\OTHER", true)).toBe("p2");
  });

  it("reads a bare shell the same way", () => {
    const bare = { projects: [{ id: "p9", workspaceRoot: "/srv/app" }] };
    expect(engine.projectIn(bare, "/srv/app/", false)).toBe("p9");
  });

  it("answers nothing for a folder the engine has no project for", () => {
    expect(engine.projectIn(snapshot, "C:/Work/Elsewhere", true)).toBeUndefined();
    // Another case is another folder when the system tells them apart.
    expect(engine.projectIn(snapshot, "c:/work/app", false)).toBeUndefined();
  });

  it("copes with a shell that is not what it expects", () => {
    expect(engine.projectIn(null, "/a", false)).toBeUndefined();
    expect(engine.projectIn("shell", "/a", false)).toBeUndefined();
    expect(engine.projectIn({ snapshot: {} }, "/a", false)).toBeUndefined();
    expect(engine.projectIn({ projects: "none" }, "/a", false)).toBeUndefined();
    expect(engine.projectIn({ projects: [null, { id: 3, workspaceRoot: "/a" }, { id: "x" }, { workspaceRoot: "/a" }] }, "/a", false)).toBeUndefined();
  });
});

describe("kits", () => {
  const kit = (instanceId: string) => ({ instanceId, settings: `C:/k/${instanceId}/settings.json`, prompt: `C:/k/${instanceId}/prompt.md`, plugins: `C:/k/${instanceId}/skills`, mcp: null });
  const thread = (id: string, instanceId: string) => ({ id, modelSelection: { instanceId } });

  it("removes only the kits no thread is on, archived ones included, and registers none that nothing uses", async () => {
    const connection = new FakeConnection();
    connection.shell = [{ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [], threads: [thread("a", "dp-open")] } }];
    connection.answers.set("orchestration.getArchivedShellSnapshot", () => Promise.resolve({ threads: [thread("b", "dp-archived")] }));
    connection.answers.set("server.getSettings", () => Promise.resolve({ providerInstances: { claudeAgent: {}, "dp-gone": {} } }));
    mocks.engineStart.mockResolvedValue({ ...INFO, kits: ["dp-open", "dp-archived", "dp-unused"] });
    mocks.connectEngine.mockResolvedValueOnce(connection);
    await engine.ensureEngine();
    await vi.waitFor(() => expect(mocks.engineSweepKits).toHaveBeenCalled());
    const mutations = connection.calls.flatMap(({ payload }) => (payload as { providerInstanceMutation?: { operation: string; instanceId: string } }).providerInstanceMutation ?? []);
    // No kit: the default Claude, and the engine's Codex switched off.
    expect(mutations.filter((one) => one.operation === "upsert").map((one) => one.instanceId)).toEqual(["claudeAgent", "codex"]);
    expect(mutations.filter((one) => one.operation === "remove").map((one) => one.instanceId)).toEqual(["dp-gone"]);
    expect(mocks.engineSweepKits).toHaveBeenCalledWith(["dp-open", "dp-archived"]);
  });

  it("registers the kits of the chats on a canvas at the start, and each other one once, before its turn", async () => {
    const { nodesStore } = await import("@/store/nodes");
    const card = (id: string, instance: string) => [id, { workspaceId: "w", kind: "terminal", payload: { title: id, agent: "claude", engine: { threadId: id, model: "m", instance } } }];
    nodesStore.setState({ nodes: Object.fromEntries([card("a", "dp-1"), card("b", "dp-1")]) as never });
    mocks.engineWriteKit.mockImplementation(async (id: string) => kit(id));
    const connection = new FakeConnection();
    mocks.engineStart.mockResolvedValue(INFO);
    mocks.connectEngine.mockResolvedValueOnce(connection);
    await engine.ensureEngine();
    await Promise.all([engine.ensureKit(connection, "dp-1"), engine.ensureKit(connection, "dp-2"), engine.ensureKit(connection, "dp-2"), engine.ensureKit(connection, "claudeAgent"), engine.ensureKit(connection, undefined)]);
    expect(mocks.engineWriteKit.mock.calls.map(([id]) => id)).toEqual(["dp-1", "dp-2"]);
    const mutations = connection.calls.flatMap(({ payload }) => (payload as { providerInstanceMutation?: { instanceId: string } }).providerInstanceMutation ?? []);
    expect(mutations.map((one) => one.instanceId)).toEqual(["claudeAgent", "codex", "dp-1", "dp-2"]);
  });

  it("stands in only for an instance the engine does not have, and takes the stand-in away", async () => {
    const connection = new FakeConnection();
    connection.answers.set("server.getSettings", () => Promise.resolve({ providerInstances: { "dp-held": {} } }));
    mocks.engineWriteKit.mockImplementation(async (id: string) => kit(id));
    await engine.ensureKit(connection, "dp-new");
    const changes = () => connection.calls.flatMap(({ payload }) => (payload as { providerInstanceMutation?: { operation: string; instanceId: string } }).providerInstanceMutation ?? []).map((one) => `${one.operation} ${one.instanceId}`);
    await (await engine.standIn(connection, "dp-held", "dp-new"))();
    expect(changes()).toEqual(["upsert dp-new"]);
    await (await engine.standIn(connection, "dp-lost", "dp-new"))();
    expect(changes()).toEqual(["upsert dp-new", "upsert dp-lost", "remove dp-lost"]);
  });

  it("removes nothing on a list that is no snapshot", async () => {
    const connection = new FakeConnection();
    connection.shell = [{ kind: "event", sequence: 3 }];
    connection.answers.set("orchestration.getArchivedShellSnapshot", () => Promise.resolve({ threads: [] }));
    mocks.engineStart.mockResolvedValue({ ...INFO, kits: ["dp-kept"] });
    mocks.connectEngine.mockResolvedValueOnce(connection);
    await engine.ensureEngine();
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.engineSweepKits).not.toHaveBeenCalled();
  });

  it("removes nothing when the archived chats cannot be read", async () => {
    const connection = new FakeConnection();
    connection.shell = [{ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [], threads: [] } }];
    connection.answers.set("orchestration.getArchivedShellSnapshot", () => Promise.reject(new Error("busy")));
    mocks.engineStart.mockResolvedValue({ ...INFO, kits: ["dp-kept"] });
    mocks.connectEngine.mockResolvedValueOnce(connection);
    await engine.ensureEngine();
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.stringify(connection.calls)).not.toContain('"remove"');
    expect(mocks.engineSweepKits).not.toHaveBeenCalled();
  });

  it("reads a choice of MCP servers alone, and hands the card's choices to the kit writer", async () => {
    expect(engine.kitArgs({ ...kit("dp-1"), mcp: "C:/k/dp-1/mcp.json" })).toContain("--mcp-config C:/k/dp-1/mcp.json --strict-mcp-config");
    mocks.engineChatKit.mockResolvedValue(kit("dp-2"));
    await engine.chatKit(new FakeConnection(), "node", "C:/code", {}, { extensions: { skillsOff: ["review"] } as never });
    expect(mocks.engineChatKit).toHaveBeenCalledWith("node", "C:/code", {}, { extensions: { skillsOff: ["review"] } });
  });

  it("has a chat's next turn read none of the project's setup when its kit says so, and keeps what it goes without", async () => {
    const { nodesStore, terminalOf } = await import("@/store/nodes");
    nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: { title: "a", agent: "claude", engine: { threadId: "t", model: "m", instance: "dp-1" } } } } as never });
    const without = () => {
      const { wentWithout, withoutRefuses, withoutFault } = terminalOf(nodesStore.getState().nodes.a) ?? {};
      return [wentWithout, withoutRefuses, withoutFault];
    };
    const connection = new FakeConnection();
    mocks.engineTurnKit.mockResolvedValueOnce({ ...kit("dp-held"), aloneIn: "C:/my code", without: 'hook "Stop"', withoutRefuses: true, withoutFault: true });
    expect(await engine.turnKit(connection, "a", "dp-1", "C:/my code")).toBe("dp-held");
    expect(mocks.engineTurnKit).toHaveBeenCalledWith("a", "dp-1", "C:/my code");
    expect(JSON.stringify(connection.calls)).toContain("--plugin-dir C:/k/dp-held/skills --setting-sources user --add-dir 'C:/my code'");
    expect(without()).toEqual(['hook "Stop"', true, true]);
    mocks.engineTurnKit.mockResolvedValueOnce(kit("dp-1"));
    expect(await engine.turnKit(connection, "a", "dp-held", "C:/my code")).toBe("dp-1");
    expect(without()).toEqual([undefined, undefined, undefined]);
  });

  it("refuses the person's turn before anything of its kit is registered or said, while a check waits for their answer", async () => {
    const { nodesStore, terminalOf } = await import("@/store/nodes");
    const { Undecided } = await import("./undecided");
    nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: { title: "a", agent: "claude", engine: { threadId: "t", model: "m", instance: "dp-1" } } } } as never });
    const connection = new FakeConnection();
    const held = { ...kit("dp-held"), without: 'hook "PreToolUse"', withoutRefuses: true, undecided: ['hook "PreToolUse"'] };
    mocks.engineTurnKit.mockResolvedValue(held);
    mocks.engineChatKit.mockResolvedValue(held);
    await expect(engine.turnKit(connection, "a", "dp-1", "C:/code", true)).rejects.toBeInstanceOf(Undecided);
    await expect(engine.chatKit(connection, "a", "C:/code", {}, {}, true)).rejects.toBeInstanceOf(Undecided);
    expect(connection.calls).toEqual([]);
    expect(terminalOf(nodesStore.getState().nodes.a)?.wentWithout).toBeUndefined();
    // Nobody's turn, or one they decided on, goes on and says it.
    await expect(engine.turnKit(connection, "a", "dp-1", "C:/code")).resolves.toBe("dp-held");
    expect(terminalOf(nodesStore.getState().nodes.a)?.wentWithout).toBe('hook "PreToolUse"');
    mocks.engineTurnKit.mockResolvedValue({ ...held, undecided: [] });
    await expect(engine.turnKit(connection, "a", "dp-1", "C:/code", true)).resolves.toBe("dp-held");
  });

  it("registers a launch's kit once, and again when its arguments change", async () => {
    const connection = new FakeConnection();
    mocks.engineChatKit.mockResolvedValueOnce(kit("dp-1")).mockResolvedValueOnce(kit("dp-1")).mockResolvedValueOnce({ ...kit("dp-1"), prompt: "C:/k/dp-1/other.md" });
    for (let launch = 0; launch < 3; launch++) expect(await engine.chatKit(connection, "node", "C:/code")).toBe("dp-1");
    expect(connection.calls.map(({ payload }) => (payload as { providerInstanceMutation: { instance: { config: { launchArgs: string } } } }).providerInstanceMutation.instance.config.launchArgs)).toEqual([
      "--settings C:/k/dp-1/settings.json --append-system-prompt-file C:/k/dp-1/prompt.md --plugin-dir C:/k/dp-1/skills",
      "--settings C:/k/dp-1/settings.json --append-system-prompt-file C:/k/dp-1/other.md --plugin-dir C:/k/dp-1/skills",
    ]);
  });

  it("hands the kit writer a role, extra folders and a night, and registers another account's kit with its Claude folder", async () => {
    const connection = new FakeConnection();
    const shape = { role: "manager" as const, addDirs: ["C:/scratch"], noPush: true };
    mocks.engineChatKit.mockResolvedValueOnce(kit("dp-m")).mockResolvedValueOnce({ ...kit("dp-m"), home: "C:/profiles/work" });
    await engine.chatKit(connection, "node", "C:/code", shape, { configDir: "C:/profiles/work" });
    expect(mocks.engineChatKit).toHaveBeenCalledWith("node", "C:/code", shape, { configDir: "C:/profiles/work" });
    // The same arguments in another account's folder: registered again.
    await engine.chatKit(connection, "node", "C:/code", shape);
    const configs = connection.calls.map(({ payload }) => (payload as { providerInstanceMutation: { instance: { config: Record<string, string> } } }).providerInstanceMutation.instance.config);
    expect(configs).toEqual([
      // No `--add-dir`: the kit's settings give the folders, or Claude Code would load the skills agents write there.
      { launchArgs: "--settings C:/k/dp-m/settings.json --append-system-prompt-file C:/k/dp-m/prompt.md --plugin-dir C:/k/dp-m/skills" },
      { launchArgs: "--settings C:/k/dp-m/settings.json --append-system-prompt-file C:/k/dp-m/prompt.md --plugin-dir C:/k/dp-m/skills", homePath: "C:/profiles/work" },
    ]);
  });
});

describe("ensureEngine", () => {
  function engineWith(...connections: FakeConnection[]) {
    mocks.engineStart.mockResolvedValue(INFO);
    for (const connection of connections) mocks.connectEngine.mockResolvedValueOnce(connection);
  }

  it("starts the engine once, connects with what it answered and sends the settings", async () => {
    const connection = new FakeConnection();
    engineWith(connection);
    await expect(engine.ensureEngine()).resolves.toBe(connection);
    expect(mocks.engineStart).toHaveBeenCalledTimes(1);
    expect(mocks.connectEngine).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:4100", "token-1");
    // Then the engine's Codex goes off: no chat runs on it, and the engine would look at it at each of its starts.
    expect(connection.calls).toEqual([
      { tag: "server.updateSettings", payload: engine.engineSettings(INFO) },
      { tag: "server.updateSettings", payload: { patch: {}, providerInstanceMutation: { operation: "upsert", instanceId: "codex", instance: { driver: "codex", enabled: false } } } },
      { tag: "server.getConfig", payload: {} },
    ]);
  });

  it("reads the engine's models again once it has fetched its list, and not on a connection that is gone", async () => {
    vi.useFakeTimers();
    const [first, second] = [new FakeConnection(), new FakeConnection()];
    engineWith(first, second);
    const asked = (connection: FakeConnection) => connection.calls.filter(({ tag }) => tag === "server.getConfig").length;
    await engine.ensureEngine();
    expect(asked(first)).toBe(1);
    await vi.advanceTimersByTimeAsync(FETCHED_BY_MS);
    expect(asked(first)).toBe(2);
    first.fireClose();
    await engine.ensureEngine();
    second.fireClose();
    await vi.advanceTimersByTimeAsync(FETCHED_BY_MS);
    expect(asked(second)).toBe(1);
    vi.useRealTimers();
  });

  it("connects all the same when the engine refuses to switch its Codex off", async () => {
    const connection = new FakeConnection();
    let codexAsked = false;
    connection.answers.set("server.updateSettings", (payload: unknown) => {
      if ((payload as { providerInstanceMutation?: { instanceId?: string } }).providerInstanceMutation?.instanceId !== "codex") return Promise.resolve({});
      codexAsked = true;
      return Promise.reject(new Error("refused"));
    });
    engineWith(connection);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(engine.ensureEngine()).resolves.toBe(connection);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("the engine's codex instance not switched off", expect.any(Error)));
    expect(codexAsked).toBe(true);
    warn.mockRestore();
  });

  it("gives up on an engine that never answers its settings, and starts again", async () => {
    vi.useFakeTimers();
    const dead = new FakeConnection();
    dead.answers.set("server.updateSettings", () => new Promise(() => {}));
    engineWith(dead);
    const first = engine.ensureEngine();
    const failed = expect(first).rejects.toThrow("did not answer in time");
    await vi.advanceTimersByTimeAsync(20_000);
    await failed;
    expect(dead.close).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("answers the same promise while it starts, and the same connection after", async () => {
    const connection = new FakeConnection();
    engineWith(connection);
    const first = engine.ensureEngine();
    const second = engine.ensureEngine();
    expect(second).toBe(first);
    await first;
    await expect(engine.ensureEngine()).resolves.toBe(connection);
    expect(mocks.engineStart).toHaveBeenCalledTimes(1);
    expect(mocks.connectEngine).toHaveBeenCalledTimes(1);
    expect(connection.calls).toHaveLength(3);
  });

  it("starts it again after the socket closed: a new address, a new key, the settings sent again", async () => {
    const first = new FakeConnection();
    const second = new FakeConnection();
    mocks.engineStart.mockResolvedValueOnce(INFO).mockResolvedValueOnce(RESTARTED);
    mocks.connectEngine.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    await engine.ensureEngine();
    first.fireClose("The engine stopped");
    await expect(engine.ensureEngine()).resolves.toBe(second);

    expect(mocks.engineStart).toHaveBeenCalledTimes(2);
    expect(mocks.connectEngine).toHaveBeenLastCalledWith("http://127.0.0.1:4200", "token-2");
    expect(second.calls).toEqual([
      { tag: "server.updateSettings", payload: engine.engineSettings(RESTARTED) },
      { tag: "server.updateSettings", payload: engine.CODEX_OFF },
      { tag: "server.getConfig", payload: {} },
    ]);
    const env = engine.engineSettings(RESTARTED).patch.mcpServers.dummyplane.transport.env;
    expect(env).toContainEqual({ name: "DUMMYPLANE_MCP_KEY", value: "key-2", sensitive: true });
  });

  it("is not undone by a late close of the connection it already replaced", async () => {
    const first = new FakeConnection();
    const second = new FakeConnection();
    mocks.engineStart.mockResolvedValue(INFO);
    mocks.connectEngine.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    await engine.ensureEngine();
    first.fireClose();
    await engine.ensureEngine();
    first.fireClose();

    await expect(engine.ensureEngine()).resolves.toBe(second);
    expect(mocks.engineStart).toHaveBeenCalledTimes(2);
  });

  it("closes the connection and tries again next time when the settings are refused", async () => {
    const first = new FakeConnection();
    const second = new FakeConnection();
    first.answers.set("server.updateSettings", () => Promise.reject(new Error("settings refused")));
    engineWith(first, second);

    await expect(engine.ensureEngine()).rejects.toThrow("settings refused");
    expect(first.close).toHaveBeenCalledTimes(1);

    await expect(engine.ensureEngine()).resolves.toBe(second);
    expect(mocks.engineStart).toHaveBeenCalledTimes(2);
    expect(second.close).not.toHaveBeenCalled();
  });

  it("gets the engine first when this PC does not have it, says how far it is, then starts it", async () => {
    const { engineGetting } = await import("./getting");
    const seen: unknown[] = [];
    engineGetting.subscribe((state) => seen.push(state.now));
    mocks.engineStart.mockRejectedValueOnce("engine-absent: 189").mockResolvedValue(INFO);
    mocks.engineGet.mockImplementation(async (told: (progress: unknown) => void) => {
      told({ step: "download", share: 0.5 });
      told({ step: "check", share: null });
    });
    mocks.connectEngine.mockResolvedValue(new FakeConnection());
    await engine.ensureEngine();
    expect(seen).toEqual([{ step: "download", share: 0 }, { step: "download", share: 0.5 }, { step: "check", share: null }, null]);
    expect(mocks.engineStart).toHaveBeenCalledTimes(2);
  });

  it("gives the reason when it could not be got, and gets it again next time", async () => {
    const { engineGetting } = await import("./getting");
    mocks.engineStart.mockRejectedValue("engine-absent: 189");
    mocks.engineGet.mockRejectedValue("engine-fetch: offline");
    await expect(engine.ensureEngine()).rejects.toBe("engine-fetch: offline");
    expect(engineGetting.getState().now).toBeNull();
    await expect(engine.ensureEngine()).rejects.toBe("engine-fetch: offline");
    expect(mocks.engineGet).toHaveBeenCalledTimes(2);
  });

  it("tries again next time when the engine would not start", async () => {
    const connection = new FakeConnection();
    mocks.engineStart.mockRejectedValueOnce(new Error("engine-missing: C:/x/t3.exe")).mockResolvedValueOnce(INFO);
    mocks.connectEngine.mockResolvedValueOnce(connection);

    await expect(engine.ensureEngine()).rejects.toThrow("engine-missing: C:/x/t3.exe");
    expect(mocks.connectEngine).not.toHaveBeenCalled();
    await expect(engine.ensureEngine()).resolves.toBe(connection);
  });

  it("tries again next time when the socket would not open", async () => {
    const connection = new FakeConnection();
    mocks.engineStart.mockResolvedValue(INFO);
    mocks.connectEngine.mockRejectedValueOnce(new Error("ticket 401 ")).mockResolvedValueOnce(connection);

    await expect(engine.ensureEngine()).rejects.toThrow("ticket 401");
    await expect(engine.ensureEngine()).resolves.toBe(connection);
    expect(mocks.engineStart).toHaveBeenCalledTimes(2);
  });
});

describe("ensureProject", () => {
  const CWD = "C:\\Work\\App\\";
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  it("takes the engine's own project for the folder from the first snapshot, then lets the stream go", async () => {
    const connection = new FakeConnection();
    connection.shell = [shellOf({ id: "proj-7", workspaceRoot: "C:/Work/App" })];

    await expect(engine.ensureProject(connection, CWD)).resolves.toBe("proj-7");
    expect(connection.streams).toHaveLength(1);
    expect(connection.streams[0].tag).toBe("orchestration.subscribeShell");
    expect(connection.streams[0].payload).toEqual({});
    expect(connection.streams[0].cancel).toHaveBeenCalledTimes(1);
    expect(connection.calls).toEqual([]);
  });

  it("reads only the first snapshot, whatever comes before and after it", async () => {
    const connection = new FakeConnection();
    connection.shell = [
      { kind: "event", sequence: 1 },
      shellOf({ id: "first", workspaceRoot: "C:/Work/App" }),
      shellOf({ id: "second", workspaceRoot: "C:/Work/App" }),
    ];
    await expect(engine.ensureProject(connection, CWD)).resolves.toBe("first");
    expect(connection.streams[0].cancel).toHaveBeenCalledTimes(1);
  });

  it("creates the project when the engine has none for the folder", async () => {
    const connection = new FakeConnection();
    connection.shell = [shellOf({ id: "other", workspaceRoot: "D:/else" })];

    const projectId = await engine.ensureProject(connection, CWD);

    expect(connection.calls).toHaveLength(1);
    const { tag, payload } = connection.calls[0];
    expect(tag).toBe("projects.mutate");
    expect(payload).toEqual({
      type: "project.create",
      commandId: expect.stringMatching(UUID),
      projectId: expect.stringMatching(UUID),
      title: "App",
      workspaceRoot: CWD,
    });
    const sent = payload as { commandId: string; projectId: string };
    expect(projectId).toBe(sent.projectId);
    expect(sent.commandId).not.toBe(sent.projectId);
  });

  it("matches the folder with the case ignored on Windows, so no second project is asked for", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
    const connection = new FakeConnection();
    connection.shell = [shellOf({ id: "proj-7", workspaceRoot: "c:/work/app" })];
    await expect(engine.ensureProject(connection, "C:\\Work\\App")).resolves.toBe("proj-7");
    expect(connection.calls).toEqual([]);
  });

  it("asks once per folder, however many chats open there at once", async () => {
    const connection = new FakeConnection();
    connection.shell = [shellOf({ id: "proj-7", workspaceRoot: "C:/Work/App" })];

    const first = engine.ensureProject(connection, "C:/Work/App");
    const second = engine.ensureProject(connection, "C:\\Work\\App\\");
    expect(second).toBe(first);
    await expect(first).resolves.toBe("proj-7");
    await expect(engine.ensureProject(connection, "C:/Work/App")).resolves.toBe("proj-7");
    expect(connection.streams).toHaveLength(1);

    connection.shell = [shellOf({ id: "proj-8", workspaceRoot: "C:/Work/Other" })];
    await expect(engine.ensureProject(connection, "C:/Work/Other")).resolves.toBe("proj-8");
    expect(connection.streams).toHaveLength(2);
  });

  it("asks again after a failure, not remembering it", async () => {
    const connection = new FakeConnection();
    connection.shellFailure = new Error("subscribe failed");
    await expect(engine.ensureProject(connection, CWD)).rejects.toThrow("subscribe failed");

    connection.shellFailure = null;
    connection.shell = [shellOf({ id: "proj-7", workspaceRoot: "C:/Work/App" })];
    await expect(engine.ensureProject(connection, CWD)).resolves.toBe("proj-7");
    expect(connection.streams).toHaveLength(2);
  });

  it("fails when the stream ends without a snapshot", async () => {
    const connection = new FakeConnection();
    connection.shell = [{ kind: "event", sequence: 1 }];
    const asked = engine.ensureProject(connection, CWD);
    // The fake's cancel ends the stream cleanly, as the engine ending it with no snapshot would.
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    connection.streams[0].cancel();
    await expect(asked).rejects.toThrow("The engine sent no list of its projects");
  });

  it("does not remember a project it failed to create", async () => {
    const connection = new FakeConnection();
    connection.shell = [shellOf()];
    connection.answers.set("projects.mutate", () => Promise.reject(new Error("Workspace X already belongs to project Y")));
    await expect(engine.ensureProject(connection, CWD)).rejects.toThrow("already belongs");

    connection.answers.clear();
    await engine.ensureProject(connection, CWD);
    expect(connection.calls.filter((call) => call.tag === "projects.mutate")).toHaveLength(2);
  });

  it("forgets the projects when the engine's connection closes: a restarted engine is asked again", async () => {
    const first = new FakeConnection();
    const second = new FakeConnection();
    mocks.engineStart.mockResolvedValue(INFO);
    mocks.connectEngine.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    first.shell = [shellOf({ id: "old", workspaceRoot: "C:/Work/App" })];
    second.shell = [shellOf({ id: "new", workspaceRoot: "C:/Work/App" })];

    await expect(engine.ensureProject(await engine.ensureEngine(), CWD)).resolves.toBe("old");
    first.fireClose();
    await expect(engine.ensureProject(await engine.ensureEngine(), CWD)).resolves.toBe("new");
  });

  it("titles a new project by the folder's name, for a path of either kind", async () => {
    const titleFor = async (cwd: string) => {
      const connection = new FakeConnection();
      connection.shell = [shellOf()];
      await engine.ensureProject(connection, cwd);
      return (connection.calls[0].payload as { title: string }).title;
    };
    // Each path is a new folder, so the project is asked for again each time.
    expect(await titleFor("C:\\Work\\Deep\\App\\")).toBe("App");
    expect(await titleFor("/home/me/site")).toBe("site");
    expect(await titleFor("/")).toBe("/");
  });
});
