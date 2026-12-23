import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineConnection } from "./connection";

vi.mock("@/ipc/claudeSessions", () => ({ claudeSessionTouch: vi.fn(() => Promise.resolve(true)) }));
vi.mock("./workplace", () => ({ workplaceOf: vi.fn((cwd: string) => Promise.resolve({ project: cwd, worktree: null })) }));
vi.mock("./link", () => ({ engineLink: { want: vi.fn(), connection: null, onChange: vi.fn(() => () => undefined) } }));
vi.mock("./engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./engine")>()),
  ensureProject: vi.fn(() => Promise.resolve("p1")),
  chatKit: vi.fn(() => Promise.resolve("dp-kit")),
}));

import { claudeSessionTouch } from "@/ipc/claudeSessions";
import { chatKit } from "./engine";
import { forgetCarried, gateThread, holdBack, importSession, isImportOf, LATE_MS, threadIds } from "./sessions";

const SESSION = "11111111-2222-3333-4444-555555555555";
const OTHER = "66666666-7777-8888-9999-000000000000";
const THREAD = `import:claudeAgent:${SESSION}`;
const SIDE = `import:claudeAgent:${OTHER}`;

/** An engine whose threads are `open` and `archived`, the import adding `imports` to the open ones; each command is kept. */
function engine(state: { open: string[]; archived: string[]; imports?: string[] }) {
  const commands: Record<string, unknown>[] = [];
  const calls: string[] = [];
  let failSwitch = 0;
  let sequence = 1;
  const hear = new Set<(id: string) => void>();
  const row = (id: string) => ({ id, projectId: "p1", title: id, modelSelection: { instanceId: "claudeAgent", model: "m" }, session: null, archivedAt: null });
  const connection = {
    call: vi.fn(async (tag: string, payload: Record<string, unknown>) => {
      calls.push(tag);
      if (tag === "orchestration.getArchivedShellSnapshot") return { threads: state.archived.map((id) => ({ id })) };
      if (tag === "orchestration.dispatchCommand") {
        commands.push(payload);
        if (payload.type === "provider.switch" && failSwitch-- > 0) throw new Error("No orchestration provider adapter is registered for dp-kit");
        if (payload.type === "thread.delete") state.archived = state.archived.filter((id) => id !== payload.threadId);
        if (payload.type === "thread.archive") {
          state.open = state.open.filter((id) => id !== payload.threadId);
          state.archived.push(payload.threadId as string);
        }
        return {};
      }
      return {};
    }),
    stream: vi.fn((tag: string, _payload: unknown, onValue: (value: unknown) => void) => {
      let end: () => void = () => undefined;
      const done = new Promise<void>((resolve) => (end = resolve));
      if (tag === "agentSessions.import") {
        calls.push(tag);
        let stopped = false;
        // One at a time, as the engine does; each shows in the list before the next is read.
        void (async () => {
          for (const id of state.imports ?? []) {
            await new Promise((resolve) => setTimeout(resolve));
            if (stopped) break;
            if (state.open.includes(id) || state.archived.includes(id)) continue;
            state.open.push(id);
            hear.forEach((tell) => tell(id));
          }
          await new Promise((resolve) => setTimeout(resolve));
          end();
        })();
        return { done, cancel: () => { stopped = true; end(); } };
      }
      const tell = (id: string) => onValue({ kind: "thread.updated", location: "active", sequence: ++sequence, thread: row(id) });
      hear.add(tell);
      queueMicrotask(() =>
        onValue({ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [], threads: state.open.map(row) } }),
      );
      return { done, cancel: () => { hear.delete(tell); end(); } };
    }),
  } as unknown as EngineConnection;
  return { connection, commands, calls, state, failSwitchTimes: (times: number) => (failSwitch = times) };
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetCarried();
});

describe("the engine's import of a Claude session", () => {
  it("knows a thread of a session by its suffix, on any instance", () => {
    expect(isImportOf(THREAD, SESSION)).toBe(true);
    expect(isImportOf(`import:dp-kit:${SESSION}`, SESSION)).toBe(true);
    expect(isImportOf(SESSION, SESSION)).toBe(false);
    expect(isImportOf(SIDE, SESSION)).toBe(false);
  });

  it("lists the open threads and the archived ones apart", async () => {
    const { connection } = engine({ open: ["a"], archived: ["b"] });
    expect(await threadIds(connection)).toEqual({ open: new Set(["a"]), archived: new Set(["b"]) });
  });

  it("touches the transcript, scans before it imports, and tells the session's thread from those the import brought besides", async () => {
    const { connection, calls } = engine({ open: ["t-chat", "import:claudeAgent:old"], archived: [], imports: [THREAD, SIDE, "import:claudeAgent:old"] });
    const imported = await importSession(connection, SESSION, "C:/code/example-project", () => false);
    expect(claudeSessionTouch).toHaveBeenCalledWith(SESSION);
    expect(calls.indexOf("agentSessions.scan")).toBeLessThan(calls.indexOf("agentSessions.import"));
    expect(imported).toEqual({ threadId: THREAD, archived: false, projectId: "p1", others: [SIDE] });
  });

  it("brings again a session held back earlier, deleted first so that it holds all it holds now", async () => {
    const { connection, commands } = engine({ open: [], archived: [THREAD], imports: [THREAD] });
    const imported = await importSession(connection, SESSION, "C:/code/example-project", () => false);
    expect(commands).toEqual([expect.objectContaining({ type: "thread.delete", threadId: THREAD })]);
    expect(imported).toMatchObject({ threadId: THREAD, archived: false, others: [] });
  });

  it("never touches a thread a node is a chat of, nor counts it among those brought", async () => {
    const { connection, commands } = engine({ open: [], archived: [THREAD], imports: [SIDE] });
    const imported = await importSession(connection, SESSION, "C:/code/example-project", (id) => id === THREAD || id === SIDE);
    expect(commands).toEqual([]);
    expect(imported).toMatchObject({ threadId: THREAD, archived: true, others: [] });
  });

  it("stops the engine's import once the thread after the session's is there, whatever came before it", async () => {
    const more = Array.from({ length: 97 }, (_, at) => `import:claudeAgent:more-${at}`);
    const { connection, state } = engine({ open: [], archived: [], imports: ["import:claudeAgent:busy", THREAD, SIDE, ...more] });
    const imported = await importSession(connection, SESSION, "C:/code/example-project", () => false);
    expect(imported).toMatchObject({ threadId: THREAD, others: ["import:claudeAgent:busy", SIDE] });
    expect(state.open).toHaveLength(3);
  });

  it("does not hold back a session another carry-over is waiting for", async () => {
    const { connection } = engine({ open: [], archived: [], imports: [THREAD, SIDE] });
    const both = await Promise.all([SESSION, OTHER].map((id) => importSession(connection, id, "C:/code/example-project", () => false)));
    expect(both.map((one) => [one.threadId, one.others])).toEqual([[THREAD, []], [SIDE, []]]);
  });

  it("holds back a thread the stopped import wrote after all, and not the one asked for", async () => {
    vi.useFakeTimers();
    try {
      const { connection, state } = engine({ open: [], archived: [], imports: [THREAD, SIDE] });
      const importing = importSession(connection, SESSION, "C:/code/example-project", () => false);
      await vi.advanceTimersByTimeAsync(50);
      await holdBack(connection, (await importing).others);
      state.open.push("import:claudeAgent:late");
      await vi.advanceTimersByTimeAsync(LATE_MS);
      expect(state.open).toEqual([THREAD]);
      expect(state.archived).toEqual([SIDE, "import:claudeAgent:late"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when the import missed the session, and still names what it brought", async () => {
    const { connection } = engine({ open: [], archived: [], imports: [SIDE] });
    expect(await importSession(connection, SESSION, "C:/code/example-project", () => false)).toMatchObject({ threadId: undefined, others: [SIDE] });
  });
});

describe("the gate of an imported thread", () => {
  it("sets its mode before it moves it onto its kit, retries a kit the engine does not hold yet, then names it", async () => {
    const { connection, commands, failSwitchTimes } = engine({ open: [THREAD], archived: [] });
    failSwitchTimes(1);
    vi.useFakeTimers();
    try {
      const gated = gateThread(connection, THREAD, { kitNode: "n1", shape: { role: "manager" }, cwd: "C:/code/example-project", mode: "edits", model: "claude-opus-5-6", effort: "high", choices: { extras: { skills: ["review"] } }, title: "Bruce" });
      await vi.runAllTimersAsync();
      expect(await gated).toBe("dp-kit");
    } finally {
      vi.useRealTimers();
    }
    expect(chatKit).toHaveBeenCalledWith(connection, "n1", "C:/code/example-project", { role: "manager" }, { extras: { skills: ["review"] } });
    expect(commands.map((c) => c.type)).toEqual(["thread.runtime-mode.set", "thread.interaction-mode.set", "provider.switch", "provider.switch", "thread.metadata.update"]);
    expect(commands[0]).toMatchObject({ threadId: THREAD, runtimeMode: "auto-accept-edits" });
    expect(commands[2]).toMatchObject({ modelSelection: { instanceId: "dp-kit", model: "claude-opus-5-6", options: [{ id: "effort", value: "high" }] } });
    expect(commands[4]).toMatchObject({ title: "Bruce" });
  });

  it("never sets full access: auto is the most it gives", async () => {
    const { connection, commands } = engine({ open: [THREAD], archived: [] });
    await gateThread(connection, THREAD, { kitNode: "n1", cwd: "C:/x", mode: "auto", model: "m" });
    expect(commands[0]).toMatchObject({ runtimeMode: "auto" });
    expect(JSON.stringify(commands)).not.toContain("full-access");
  });

  it("holds back what an import brought: asking first, then archived; a failure leaves the next ones held back still", async () => {
    const { connection, commands, state } = engine({ open: [SIDE, "x"], archived: [] });
    vi.mocked(connection.call).mockImplementationOnce(() => Promise.reject(new Error("gone")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await holdBack(connection, ["x", SIDE]);
    warn.mockRestore();
    expect(commands.filter((c) => c.threadId === SIDE).map((c) => [c.type, c.runtimeMode])).toEqual([
      ["thread.runtime-mode.set", "approval-required"],
      ["thread.archive", undefined],
    ]);
    expect(state.archived).toContain(SIDE);
  });
});
