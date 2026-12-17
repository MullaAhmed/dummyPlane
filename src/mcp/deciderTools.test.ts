// @vitest-environment happy-dom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { agentChanged } from "@/agents/agentChanges";
import { CLAUDE, GUARDED, PERMISSION, WORKING } from "@/agents/dialogFixtures";
import { pulseWire, talk } from "@/agents/talkWires";
import { answerQuestion, askedQuestion, noticeRefusal } from "@/autonomy/dispatch";
import { ptySendText, ptyWrite } from "@/ipc/pty";
import { freshText, terminalText, touchedAgo, typedAgo } from "@/nodes/terminal/registry";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/app/log", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/app/log")>()), logInfo: vi.fn() }));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/nodes/terminal/registry", () => ({
  freshText: vi.fn(() => ""),
  terminalText: vi.fn(() => ""),
  typedAgo: vi.fn(() => Infinity),
  touchedAgo: vi.fn(() => Infinity),
  quietFor: vi.fn(() => Infinity),
  relaunchTerminal: vi.fn(() => Promise.resolve()),
  isLiveInRust: vi.fn(() => false),
}));
vi.mock("@/mission/launch", () => ({ deliveryPending: vi.fn(() => false) }));
vi.mock("@/mission/events", () => ({ pendingEvents: vi.fn(() => []), TYPING_PAUSE_MS: 4000, notify: vi.fn() }));
vi.mock("@/agents/remoteControl", () => ({ remoteBusy: vi.fn(() => false) }));
vi.mock("@/agents/talkWires", () => ({ talk: vi.fn(), pulseWire: vi.fn() }));
vi.mock("@/agents/agentChanges", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/agentChanges")>()), agentChanged: vi.fn() }));
// Which question was handed over is the dispatcher's to say: here each case says it.
vi.mock("@/autonomy/dispatch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autonomy/dispatch")>()),
  askedQuestion: vi.fn(),
  answerQuestion: vi.fn(),
  noticeRefusal: vi.fn(),
}));
vi.mock("@excalidraw/excalidraw", () => ({}));

const IDS = ["decider", "loki", "sif", "odin", "vision"];

const call = (name: string, args: Record<string, unknown>) =>
  answer({ callId: 1, nodeId: "decider", method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;

/** Each terminal's screen, and its agent's activity. */
let screens: Record<string, string> = {};
const activity = (nodeId: string, state: AgentActivity["activity"]) =>
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [nodeId]: { activity: state, since: 1 } } }));

const onNo = (screen: string) => screen.replace(" ❯ 1. Yes", "   1. Yes").replace("   2. No", " ❯ 2. No");

/** The captured permission request of a Bash command, asking to run `command` instead. */
function permissionFor(command: string): string {
  const lines = PERMISSION.split("\n");
  const first = lines.findIndex((line) => line.startsWith(" │"));
  const kept = lines.filter((line) => !line.startsWith(" │"));
  kept.splice(first, 0, ` │ ${command}`);
  return kept.join("\n");
}

/** Loki waits on `screen`; the arrows and Enter it is sent move its cursor and close it, as Claude Code does. */
function waitsOn(screen: string) {
  activity("loki", "waiting");
  screens.loki = screen;
  vi.mocked(ptyWrite).mockImplementation(async (_id, keys) => {
    if (keys === "\x1b[B") screens.loki = onNo(screen);
    if (keys === "\r") screens.loki = CLAUDE;
  });
}
const readDialogOfLoki = async () => JSON.parse(textOf(await call("answer_dialog", { agent: "Loki" })));

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  const create = (workspaceId: string, id: string, name: string, extra: Record<string, unknown> = {}) =>
    nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...extra } } as never);
  await create("w1", "decider", "Decider", { decider: true });
  await create("w1", "loki", "Loki", { autonomous: true });
  await create("w1", "sif", "Sif", { autonomous: true });
  await create("w1", "odin", "Odin");
  await create("w2", "vision", "Vision", { autonomous: true });
});

beforeEach(() => {
  screens = {};
  vi.mocked(freshText).mockImplementation((nodeId) => screens[nodeId] ?? CLAUDE);
  vi.mocked(terminalText).mockImplementation((nodeId) => `the end of ${nodeId}'s screen`);
  vi.mocked(typedAgo).mockReturnValue(Infinity);
  vi.mocked(touchedAgo).mockReturnValue(Infinity);
  for (const id of IDS) {
    terminalStatusStore.getState().set(id, { state: "running" });
    activity(id, "idle");
  }
  vi.mocked(ptySendText).mockClear();
  vi.mocked(ptyWrite).mockReset().mockResolvedValue(undefined);
  vi.mocked(askedQuestion).mockReset();
  vi.mocked(answerQuestion).mockClear();
  vi.mocked(noticeRefusal).mockClear();
  vi.mocked(agentChanged).mockClear();
  vi.mocked(talk).mockClear();
  vi.mocked(pulseWire).mockClear();
  vi.mocked(toast).mockClear();
});

describe("a Decider's tools", () => {
  it("are answer_dialog, read_agent, reply_agent and notes, and no other", async () => {
    const listed = (await answer({ callId: 1, nodeId: "decider", method: "tools/list", params: {} })) as { tools: { name: string }[] };
    expect(listed.tools.map((tool) => tool.name)).toEqual(["answer_dialog", "read_agent", "reply_agent", "notes"]);
  });

  it("refuse a call to spawn_agent or run_command", async () => {
    for (const name of ["spawn_agent", "run_command"]) {
      const result = await call(name, { agent: "Loki", command: "/compact", task: "x", title: "x", skills: [], mcp_servers: [], plugins: [] });
      expect(result.isError, name).toBe(true);
      expect(textOf(result)).toContain(`A Decider has no ${name}`);
    }
    expect(ptySendText).not.toHaveBeenCalled();
  });
});

describe("whom a Decider acts on", () => {
  it("is the autonomous agents of its workspace, by name or id", async () => {
    expect(textOf(await call("read_agent", { agent: "Loki" }))).toBe("the end of loki's screen");
    expect(textOf(await call("read_agent", { agent: "sif" }))).toBe("the end of sif's screen");
  });

  it("is neither another workspace's autonomous agent nor an agent that is not autonomous, and the refusal names whom it may act on", async () => {
    for (const agent of ["Vision", "vision", "Odin", "odin"]) {
      for (const tool of ["read_agent", "answer_dialog"]) {
        const result = await call(tool, { agent });
        expect(result.isError, `${tool} ${agent}`).toBe(true);
        expect(textOf(result)).toBe(`${agent} is not an autonomous agent of your workspace. Yours: Loki, Sif.`);
      }
    }
    expect(terminalText).not.toHaveBeenCalledWith("vision", expect.anything());
    expect(terminalText).not.toHaveBeenCalledWith("odin", expect.anything());
    expect(ptyWrite).not.toHaveBeenCalled();
  });
});

describe("a Decider's answer_dialog", () => {
  it("refuses Yes to a git push, and says so when the dialog is read", async () => {
    waitsOn(permissionFor("git push origin main"));
    const read = await readDialogOfLoki();
    expect(read.options).toEqual([
      { option: "1. Yes", may_pick: false, why: expect.stringContaining("git push") },
      { option: "2. No", may_pick: true },
    ]);
    const refused = await call("answer_dialog", { agent: "Loki", dialog: read.dialog, option: "1" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("outward-facing or irreversible (git push)");
    expect(ptyWrite).not.toHaveBeenCalled();
    expect(agentChanged).not.toHaveBeenCalled();
  });

  it("picks Yes for npm test, tells the user once, and lights its own wire, no talk wire", async () => {
    waitsOn(permissionFor("npm test"));
    const read = await readDialogOfLoki();
    expect(read.options).toEqual([{ option: "1. Yes", may_pick: true }, { option: "2. No", may_pick: true }]);
    const picked = await call("answer_dialog", { agent: "Loki", dialog: read.dialog, option: "1" });
    expect(picked.isError).toBeUndefined();
    expect(vi.mocked(ptyWrite).mock.calls).toEqual([["loki", "\r"]]);
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(agentChanged).toHaveBeenCalledWith({ agentId: "decider", workspaceId: "w1", nodeId: "loki", text: { who: "Decider", what: "Do you want to proceed?", did: "answered Loki: 1. Yes" } });
    expect(talk).not.toHaveBeenCalled();
    expect(pulseWire).toHaveBeenCalledWith("decider", "loki");
    expect(toast).not.toHaveBeenCalled();
  });

  it("tells the dispatcher of a No, so that the agent it stops is handed back once it rests", async () => {
    // The cursor on No, as the Decider's arrows would leave it.
    waitsOn(permissionFor("git push origin main").replace(" ❯ 1. Yes", "   1. Yes").replace("   2. No", " ❯ 2. No"));
    const read = await readDialogOfLoki();
    const picked = await call("answer_dialog", { agent: "Loki", dialog: read.dialog, option: "2" });
    expect(picked.isError).toBeUndefined();
    expect(noticeRefusal).toHaveBeenCalledWith("loki");
  });

  it("tells the dispatcher nothing of a Yes", async () => {
    waitsOn(permissionFor("npm test"));
    const read = await readDialogOfLoki();
    await call("answer_dialog", { agent: "Loki", dialog: read.dialog, option: "1" });
    expect(noticeRefusal).not.toHaveBeenCalled();
  });

  it("leaves a prompt of dummyPlane's guard to the user, even No", async () => {
    waitsOn(GUARDED);
    const read = await readDialogOfLoki();
    expect(read.options.map((option: { may_pick: boolean }) => option.may_pick)).toEqual([false, false]);
    const refused = await call("answer_dialog", { agent: "Loki", dialog: read.dialog, option: "2" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("even No");
    expect(ptyWrite).not.toHaveBeenCalled();
    expect(agentChanged).not.toHaveBeenCalled();
  });
});

describe("reply_agent", () => {
  const reply = (agent: string, text: string) => call("reply_agent", { agent, text });
  /** Loki ended its turn on a question handed over, and rests at its prompt. */
  const asked = () => vi.mocked(askedQuestion).mockReturnValue(1);

  async function refusedFor(agent: string, text: string, why: string) {
    const result = await reply(agent, text);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(why);
    expect(ptySendText).not.toHaveBeenCalled();
    expect(answerQuestion).not.toHaveBeenCalled();
    expect(agentChanged).not.toHaveBeenCalled();
  }

  it("types nothing into an agent that is not autonomous", async () => {
    asked();
    await refusedFor("Odin", "Yes.", "Odin is not an autonomous agent of your workspace");
  });

  it("types nothing when no question was handed over", async () => {
    await refusedFor("Loki", "Yes.", "Loki was not handed to you at rest");
  });

  it("types nothing into an agent that works again", async () => {
    asked();
    activity("loki", "working");
    screens.loki = WORKING;
    await refusedFor("Loki", "Yes.", "Loki is working");
  });

  it("types no empty answer", async () => {
    asked();
    await refusedFor("Loki", " \n ", "Write the answer as text");
  });

  it("types the answer as the Decider's, once, and tells the user", async () => {
    asked();
    const result = await reply("Loki", "Use SQLite.");
    expect(result.isError).toBeUndefined();
    expect(vi.mocked(ptySendText).mock.calls).toEqual([["loki", "[dummyPlane] The Decider answers for the user: Use SQLite."]]);
    expect(answerQuestion).toHaveBeenCalledWith("loki");
    expect(agentChanged).toHaveBeenCalledTimes(1);
    expect(agentChanged).toHaveBeenCalledWith({ agentId: "decider", workspaceId: "w1", nodeId: "loki", text: { who: "Decider", what: "Use SQLite.", did: "answered Loki" } });
    expect(pulseWire).toHaveBeenCalledWith("decider", "loki");
    expect(talk).not.toHaveBeenCalled();
  });

  it("types an answer of several lines as one line", async () => {
    asked();
    await reply("Loki", "Use SQLite.\nKeep the schema.");
    expect(vi.mocked(ptySendText).mock.calls).toEqual([["loki", "[dummyPlane] The Decider answers for the user: Use SQLite. Keep the schema."]]);
  });
});
