// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { clearWirePulses, wireActivityStore } from "@/canvas/wireActivity";
import type { Activity } from "@/ipc/activity";
import type { AgentId } from "@/ipc/pty";
import { beginBoot, endBoot } from "@/nodes/terminal/boot";
import { resumeQueue } from "@/engine/chatCommands";
import { sendChatLine, stopChat } from "@/engine/chatSession";
import { chatOf, chatStore } from "@/engine/chatStore";
import { withSendFailed, withSent, withStopAsked, withStopFailed } from "@/engine/reducer";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import {
  canPause,
  canResume,
  pauseAgents,
  pauseAll,
  pausableAmong,
  pausedStore,
  pausedText,
  RESUME_WINDOW_MS,
  resumeAgent,
  resumableAmong,
  resumeAgents,
  sendCommand,
  resumedText,
  sendToAgents,
  skippedText,
  startingText,
  unsuitedText,
  waitingText,
} from "./broadcast";

vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), sendChatLine: vi.fn(() => Promise.resolve()), stopChat: vi.fn() }));
vi.mock("@/engine/chatCommands", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatCommands")>()), resumeQueue: vi.fn(() => Promise.resolve(true)) }));

let calls: { cmd: string; nodeId: string; text?: string; images?: string[] }[];
let dead: Set<string>;

beforeEach(() => {
  calls = [];
  dead = new Set();
  mockIPC((cmd, args) => {
    if (cmd !== "pty_send_text" && cmd !== "pty_interrupt") return;
    const { nodeId, text, images } = args as { nodeId: string; text?: string; images?: string[] };
    if (dead.has(nodeId)) throw { kind: "notFound", message: "aucun terminal actif" };
    calls.push({ cmd, nodeId, text, ...(images ? { images } : {}) });
    return cmd === "pty_interrupt" ? true : undefined;
  });
});
afterEach(() => clearMocks());

async function agent(id: string, agentId: AgentId, state: "running" | "stopped" | "starting", activity?: Activity) {
  await nodesStore.getState().create(id, {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: id, name: id[0].toUpperCase() + id.slice(1), agent: agentId, cwd: "C:/code", shell: "default", command: "" },
  });
  terminalStatusStore.getState().set(id, { state });
  if (activity) agentActivityStore.getState().apply({ nodeId: id, activity, since: 0 });
}

/** A chat run by the engine: a terminal node whose payload carries `engine`, with no PTY behind it. */
async function chat(id: string, state: "running" | "stopped", activity?: Activity) {
  await nodesStore.getState().create(id, {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: id, name: id[0].toUpperCase() + id.slice(1), agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: `t-${id}`, model: "claude-sonnet-5-6" } },
  });
  terminalStatusStore.getState().set(id, { state });
  if (activity) agentActivityStore.getState().apply({ nodeId: id, activity, since: 0 });
}

describe("sendToAgents", () => {
  it("types the command into the running agents and names the stopped ones", async () => {
    await agent("batman", "claude", "running", "idle");
    await agent("cyborg", "claude", "stopped");
    await agent("flash", "codex", "stopped");
    expect(await sendToAgents(["batman", "cyborg", "flash"], "lance les tests")).toEqual({ sent: 1, skipped: ["Cyborg", "Flash"], waiting: [], unsuited: [], without: [], starting: [] });
    expect(calls).toEqual([{ cmd: "pty_send_text", nodeId: "batman", text: "lance les tests" }]);
  });

  it("pastes a message's images alone before its text to Claude Code and Codex, writes them in it for other agents, and leaves them out for a shell (attachments)", async () => {
    await agent("batman", "claude", "running", "idle");
    await agent("flash", "codex", "running", "idle");
    await agent("storm", "gemini", "running", "idle");
    await agent("robin", "shell", "running");
    const images = [String.raw`C:\cache\paste-1.png`, String.raw`"C:\Users\Jane Doe\paste-2.png"`];
    expect(await sendToAgents(["batman", "flash", "storm", "robin"], "what is wrong here?", undefined, images)).toEqual({ sent: 4, skipped: [], waiting: [], unsuited: [], without: [], starting: [] });
    expect(calls).toEqual([
      { cmd: "pty_send_text", nodeId: "batman", text: "what is wrong here?", images },
      { cmd: "pty_send_text", nodeId: "flash", text: "what is wrong here?", images },
      { cmd: "pty_send_text", nodeId: "storm", text: String.raw`C:\cache\paste-1.png "C:\Users\Jane Doe\paste-2.png" what is wrong here?` },
      { cmd: "pty_send_text", nodeId: "robin", text: "what is wrong here?" },
    ]);
  });

  it("sends a text without images as before: no images in the call (attachments)", async () => {
    await agent("batman", "claude", "running", "idle");
    await sendToAgents(["batman"], "lance les tests", undefined, []);
    expect(calls).toEqual([{ cmd: "pty_send_text", nodeId: "batman", text: "lance les tests" }]);
  });

  it("names an agent still in its staggered start apart from the stopped ones", async () => {
    await agent("batman", "claude", "running", "idle");
    await agent("cyborg", "claude", "starting");
    expect(await sendToAgents(["batman", "cyborg"], "go")).toEqual({ sent: 1, skipped: [], waiting: [], unsuited: [], without: [], starting: ["Cyborg"] });
    expect(startingText(["Cyborg"])).toEqual({ title: "1 starting agent skipped", description: "Cyborg: try again in a moment" });
    expect(startingText([])).toBeNull();
  });

  it("types into an agent whose CLI still starts once its prompt is up, not into its shell (bug 17 Dec)", async () => {
    await agent("hulk", "claude", "running", "idle");
    const token = beginBoot("hulk");
    const sent = sendToAgents(["hulk"], "carry on");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toEqual([]);
    await endBoot("hulk", token, "ready");
    expect(await sent).toEqual({ sent: 1, skipped: [], waiting: [], unsuited: [], without: [], starting: [] });
    expect(calls).toEqual([{ cmd: "pty_send_text", nodeId: "hulk", text: "carry on" }]);
  });

  it("types nothing into a question an agent's CLI asks as it starts, nor into one that ended or showed no prompt", async () => {
    for (const [id, outcome] of [
      ["loki", "question"],
      ["thor", "gone"],
      ["odin", "unsure"],
    ] as const) {
      await agent(id, "claude", "running", "idle");
      const token = beginBoot(id);
      const sent = sendToAgents([id], "carry on");
      await endBoot(id, token, outcome);
      const name = id[0].toUpperCase() + id.slice(1);
      expect(await sent).toEqual(
        outcome === "question"
          ? { sent: 0, skipped: [], waiting: [name], unsuited: [], without: [], starting: [] }
          : { sent: 0, skipped: [name], waiting: [], unsuited: [], without: [], starting: [] },
      );
    }
    expect(calls).toEqual([]);
  });

  it("counts an agent whose process just died as ignored", async () => {
    await agent("superman", "claude", "running", "idle");
    dead.add("superman");
    expect(await sendToAgents(["superman"], "x")).toEqual({ sent: 0, skipped: ["Superman"], waiting: [], unsuited: [], without: [], starting: [] });
  });

  it("leaves an agent waiting for an answer alone: Enter would approve its dialog", async () => {
    await agent("aquaman", "claude", "running", "waiting");
    await agent("shazam2", "codex", "running", "working");
    expect(await sendToAgents(["aquaman", "shazam2"], "lance les tests")).toEqual({ sent: 1, skipped: [], waiting: ["Aquaman"], unsuited: [], without: [], starting: [] });
    expect(calls.map((c) => c.nodeId)).toEqual(["shazam2"]);
  });

  it("types a /command to the agents only: a shell would run it as a program", async () => {
    await agent("batman", "claude", "running", "idle");
    await agent("cyborg", "shell", "running");
    await agent("flash", "codex", "running", "idle");
    expect(await sendToAgents(["batman", "cyborg", "flash"], "/compact keep the plan")).toEqual({ sent: 2, skipped: [], waiting: [], unsuited: ["Cyborg"], without: [], starting: [] });
    expect(calls.map((c) => c.nodeId)).toEqual(["batman", "flash"]);
    calls = [];
    expect((await sendToAgents(["cyborg"], "npm test")).sent).toBe(1);
  });

  it("types a command of the list in each CLI's own words, and leaves out, by name, the CLI that has none", async () => {
    await agent("batman", "claude", "running", "idle");
    await agent("gem", "gemini", "running", "idle");
    await agent("flash", "codex", "running", "idle");
    await agent("grokky", "grok", "running", "idle");
    expect(await sendToAgents(["batman", "gem", "flash", "grokky"], "/compact keep the plan")).toMatchObject({ sent: 4, without: [] });
    expect(Object.fromEntries(calls.map((c) => [c.nodeId, c.text]))).toEqual({ batman: "/compact keep the plan", gem: "/compress keep the plan", flash: "/compact keep the plan", grokky: "/compact keep the plan" });
    calls = [];
    // Effort: Claude's and Grok's only. Gemini has none, and Codex asks in its own /model menu.
    expect(await sendToAgents(["batman", "gem", "flash", "grokky"], "/effort high")).toMatchObject({ sent: 2, without: ["Gem", "Flash"] });
    expect(calls.map((c) => `${c.nodeId}: ${c.text}`)).toEqual(["batman: /effort high", "grokky: /effort high"]);
    calls = [];
    // A command that is not of the list goes as typed, to every agent.
    expect(await sendToAgents(["batman", "gem"], "/mcp list")).toMatchObject({ sent: 2, without: [] });
    expect(calls.map((c) => c.text)).toEqual(["/mcp list", "/mcp list"]);
  });

  it("says which agents a command was not sent to", async () => {
    await agent("batman", "claude", "running", "idle");
    await agent("gem", "gemini", "running", "idle");
    const warning = vi.spyOn(toast, "warning").mockImplementation(() => "");
    await sendCommand(["batman", "gem"], "/fast");
    expect(warning).toHaveBeenCalledWith("/fast not sent to Gem", { description: "Its CLI has no such command" });
  });
});

describe("skippedText / pausedText / resumedText", () => {
  it("says who was ignored and how many were paused or resumed", () => {
    expect(skippedText([])).toBeNull();
    expect(skippedText(["Cyborg"])).toEqual({ title: "1 stopped agent skipped", description: "Cyborg" });
    expect(skippedText(["Cyborg", "Flash"])).toEqual({ title: "2 stopped agents skipped", description: "Cyborg, Flash" });
    expect(unsuitedText([])).toBeNull();
    expect(unsuitedText(["Cyborg"])).toEqual({ title: "1 plain terminal skipped", description: "Cyborg: / commands only go to agents" });
    expect(unsuitedText(["Cyborg", "Robin"])).toEqual({ title: "2 plain terminals skipped", description: "Cyborg, Robin: / commands only go to agents" });
    expect(waitingText([])).toBeNull();
    expect(waitingText(["Aquaman"])).toEqual({ title: "1 waiting agent skipped", description: "Aquaman: answer in its terminal" });
    expect(waitingText(["Aquaman", "Batman"])).toEqual({ title: "2 waiting agents skipped", description: "Aquaman, Batman: answer in their terminals" });
    expect(pausedText(0)).toBe("No running agent to pause");
    expect(pausedText(1)).toBe("1 agent paused");
    expect(pausedText(5)).toBe("5 agents paused");
    expect(resumedText(0)).toBe("No paused agent to resume");
    expect(resumedText(3)).toBe("3 agents resumed");
  });
});

describe("canPause / canResume", () => {
  it("pauses a running agent at work, never a shell", () => {
    expect(canPause({ agent: "claude", running: true, activity: "working" })).toBe(true);
    expect(canPause({ agent: "claude", running: true, activity: "idle" })).toBe(false);
    expect(canPause({ agent: "claude", running: false, activity: "working" })).toBe(false);
    expect(canPause({ agent: "shell", running: true, activity: "working" })).toBe(false);
  });

  it("resumes a running agent that is idle, never a shell", () => {
    expect(canResume({ agent: "codex", running: true, activity: "idle" })).toBe(true);
    expect(canResume({ agent: "codex", running: true, activity: undefined })).toBe(true);
    expect(canResume({ agent: "codex", running: true, activity: "working" })).toBe(false);
    expect(canResume({ agent: "codex", running: true, activity: "waiting" })).toBe(false);
    expect(canResume({ agent: "shell", running: true, activity: "idle" })).toBe(false);
  });
});

describe("pauseAgents / resumeAgents", () => {
  it("forgets a pause once the agent works or waits again, or its process stops", async () => {
    await agent("wanda", "claude", "running", "idle");
    await agent("hawkgirl", "claude", "running", "idle");
    await agent("hawkeye", "claude", "running", "idle");
    await agent("groot", "claude", "running", "idle");
    pausedStore.getState().mark(["wanda", "hawkgirl", "hawkeye", "groot"], 1000);
    // Restarted by hand, or sent a command from the bar.
    agentActivityStore.getState().apply({ nodeId: "wanda", activity: "working", since: 2000 });
    agentActivityStore.getState().apply({ nodeId: "hawkeye", activity: "waiting", since: 2000 });
    terminalStatusStore.getState().set("hawkgirl", { state: "exited", code: 0 });
    const { pausedAt } = pausedStore.getState();
    expect([pausedAt.wanda, pausedAt.hawkgirl, pausedAt.hawkeye]).toEqual([undefined, undefined, undefined]);
    expect(pausedAt.groot).toBe(1000);
  });

  it("pauses the agents at work and remembers when", async () => {
    await agent("ironman", "claude", "running", "working");
    await agent("deadpool", "claude", "running", "idle");
    await agent("daredevil", "shell", "running", "working");
    expect(await pauseAgents(["ironman", "deadpool", "daredevil"], "person", 1000)).toBe(1);
    expect(calls).toEqual([{ cmd: "pty_interrupt", nodeId: "ironman", text: undefined }]);
    expect(pausedStore.getState().pausedAt.ironman).toBe(1000);
  });

  it("resumes only the agents it paused less than a day ago, once idle", async () => {
    const now = 10 * RESUME_WINDOW_MS;
    await agent("robin", "claude", "running", "idle");
    await agent("zatanna", "claude", "running", "idle");
    await agent("shazam", "claude", "running", "idle");
    await agent("batgirl", "claude", "running", "working");
    pausedStore.getState().mark(["robin", "batgirl"], now - 3_600_000);
    pausedStore.getState().mark(["shazam"], now - RESUME_WINDOW_MS - 1);
    expect(await resumeAgents(["robin", "zatanna", "shazam", "batgirl"], now)).toBe(1);
    // On its own line: Claude Code puts a prompt interrupted before any answer back in its input.
    expect(calls).toEqual([{ cmd: "pty_send_text", nodeId: "robin", text: "\ncontinue" }]);
    expect(pausedStore.getState().pausedAt.robin).toBeUndefined();
    expect(pausedStore.getState().pausedAt.batgirl).toBeDefined();
  });
});

describe("resumeAgent when the process just died", () => {
  it("says so instead of leaving the rejection unhandled, and stays paused", async () => {
    const warning = vi.spyOn(toast, "warning").mockImplementation(() => "");
    await agent("flash2", "claude", "running", "idle");
    pausedStore.getState().mark(["flash2"], 1);
    dead.add("flash2");
    await expect(resumeAgent("flash2")).resolves.toBe(false);
    expect(warning).toHaveBeenCalledWith("Flash2 could not resume", { description: "Its process just stopped" });
    expect(pausedStore.getState().pausedAt.flash2).toBe(1);
    warning.mockRestore();
  });
});

describe("a Fleet, written to by name", () => {
  async function fleet(state: "running" | "stopped", activity?: Activity) {
    await nodesStore.getState().create("chef", {
      workspaceId: "w1",
      kind: "fleet",
      payload: { name: "Atlas", session: { title: "Atlas", name: "Atlas", agent: "claude", cwd: "C:/code", shell: "default", command: "" } },
    });
    terminalStatusStore.getState().set("chef", { state });
    if (activity) agentActivityStore.getState().apply({ nodeId: "chef", activity, since: 0 });
  }

  it("takes the text in its own session, as an agent does", async () => {
    await fleet("running", "idle");
    expect(await sendToAgents(["chef"], "plan the migration")).toEqual({ sent: 1, skipped: [], waiting: [], unsuited: [], without: [], starting: [] });
    expect(calls).toEqual([{ cmd: "pty_send_text", nodeId: "chef", text: "plan the migration" }]);
  });

  it("is named by its own name when it is stopped, and left alone while it waits for an answer", async () => {
    await fleet("stopped");
    expect((await sendToAgents(["chef"], "go")).skipped).toEqual(["Atlas"]);
    terminalStatusStore.getState().set("chef", { state: "running" });
    agentActivityStore.getState().apply({ nodeId: "chef", activity: "waiting", since: 0 });
    expect((await sendToAgents(["chef"], "go")).waiting).toEqual(["Atlas"]);
    expect(calls).toEqual([]);
  });
});

describe("sendCommand and agents still starting", () => {
  it("warns about them apart from the stopped ones", async () => {
    const warning = vi.spyOn(toast, "warning").mockImplementation(() => "");
    await agent("batman", "claude", "running", "idle");
    await agent("cyborg", "claude", "starting");
    await agent("flash", "claude", "stopped");
    // How many it reached: the one running agent (the goal field reads it).
    expect(await sendCommand(["batman", "cyborg", "flash"], "go")).toBe(1);
    expect(warning.mock.calls).toEqual([
      ["1 stopped agent skipped", { description: "Flash" }],
      ["1 starting agent skipped", { description: "Cyborg: try again in a moment" }],
    ]);
    warning.mockRestore();
  });

  it("lights the wires of the agents the command was typed into, and only those", async () => {
    clearWirePulses();
    const warning = vi.spyOn(toast, "warning").mockImplementation(() => "");
    await agent("batman", "claude", "running", "idle");
    await agent("flash", "claude", "stopped");
    await sendCommand(["batman", "flash"], "go");
    expect(wireActivityStore.getState().pulses).toEqual({ batman: { direction: "toAgent", at: expect.any(Number) } });
    warning.mockRestore();
    clearWirePulses();
  });
});

describe("a chat run by the engine", () => {
  beforeEach(() => {
    vi.mocked(sendChatLine).mockReset();
    vi.mocked(sendChatLine).mockResolvedValue(undefined);
  });

  /** A chat at work: its run under way, as the engine's stream would have it. */
  async function working(id: string) {
    await chat(id, "running", "working");
    chatStore.getState().update(id, (state) => ({ ...state, runs: { [`run-${id}`]: { id: `run-${id}`, ordinal: 1, status: "running", begun: true } } }) as typeof state);
  }
  /** The engine settles the run: the chat rests. */
  const rests = (id: string) => agentActivityStore.getState().apply({ nodeId: id, activity: "idle", since: 1 });

  beforeEach(() => {
    pausedStore.setState({ pausedAt: {} });
    vi.mocked(resumeQueue).mockClear();
    vi.mocked(stopChat).mockReset();
    vi.mocked(stopChat).mockImplementation(async (id) => chatStore.getState().update(id, (state) => withStopAsked(state, `run-${id}`)));
  });

  it("pauses while at work, and is resumed only when dummyPlane paused it", () => {
    expect(canPause({ agent: "claude", running: true, activity: "working", chat: true })).toBe(true);
    // Stopped by hand, or at rest of itself: it stays so.
    expect(canResume({ agent: "claude", running: true, activity: "idle", chat: true })).toBe(false);
    expect(canResume({ agent: "claude", running: true, activity: "idle", chat: true, paused: true })).toBe(true);
    expect(canPause({ agent: "claude", running: true, activity: "waiting", chat: true })).toBe(false);
  });

  it("has its run stopped, once, and only the ones at work: a question stays, a chat at rest too", async () => {
    await working("jarvis");
    await chat("friday", "running", "idle");
    await chat("karen", "running", "waiting");
    await agent("ironman2", "claude", "running", "working");
    const all = ["jarvis", "friday", "karen", "ironman2"];
    expect(pausableAmong(all)).toEqual(["jarvis", "ironman2"]);
    expect(await pauseAgents(all, "person", 1000)).toBe(2);
    expect(stopChat).toHaveBeenCalledExactlyOnceWith("jarvis", "person");
    expect(calls).toEqual([{ cmd: "pty_interrupt", nodeId: "ironman2", text: undefined }]);
    expect(Object.keys(pausedStore.getState().pausedAt).sort()).toEqual(["ironman2", "jarvis"]);
  });

  it("stops the one agent named, no other (the Fleet's interrupt)", async () => {
    await working("edith");
    await working("veronica");
    expect(await pauseAgents(["edith"], "person", 1000)).toBe(1);
    expect(stopChat).toHaveBeenCalledExactlyOnceWith("edith", "person");
    expect(chatOf("veronica").stopping).toEqual([]);
  });

  it("gets continue and its held queue goes on, once, and only where Pause stopped it", async () => {
    await working("jocasta");
    await chat("homer", "running", "idle");
    await pauseAgents(["jocasta", "homer"], "person", 1000);
    rests("jocasta");
    expect(resumableAmong(["jocasta", "homer"], 2000)).toEqual(["jocasta"]);
    const both = await Promise.all([resumeAgents(["jocasta", "homer"], 2000), resumeAgents(["jocasta", "homer"], 2000)]);
    expect(both).toEqual([1, 0]);
    expect(sendChatLine).toHaveBeenCalledExactlyOnceWith("jocasta", "continue");
    expect(resumeQueue).toHaveBeenCalledExactlyOnceWith("jocasta");
    expect(await resumeAgent("homer")).toBe(false);
  });

  it("is not resumed while its card's Continue is on its way, and is again if that did not arrive", async () => {
    await working("okoye");
    await pauseAgents(["okoye"], "person", 1000);
    rests("okoye");
    chatStore.getState().update("okoye", (state) => withSent(state, "m1", "Continue what you were doing"));
    expect(resumableAmong(["okoye"], 2000)).toEqual([]);
    expect(await resumeAgents(["okoye"], 2000)).toBe(0);
    expect(await resumeAgent("okoye")).toBe(false);
    expect(sendChatLine).not.toHaveBeenCalled();
    chatStore.getState().update("okoye", (state) => withSendFailed(state, "m1"));
    expect(await resumeAgents(["okoye"], 2000)).toBe(1);
    expect(sendChatLine).toHaveBeenCalledExactlyOnceWith("okoye", "continue");
  });

  it("keeps its mark when its continue did not reach the engine", async () => {
    await working("ultron");
    await pauseAgents(["ultron"], "person", 1000);
    rests("ultron");
    vi.mocked(sendChatLine).mockRejectedValueOnce(new Error("not sent"));
    expect(await resumeAgents(["ultron"], 2000)).toBe(0);
    expect(resumeQueue).not.toHaveBeenCalled();
    expect(pausedStore.getState().pausedAt.ultron).toBe(1000);
  });

  it("is not counted when it could not be stopped, and Pause all says who", async () => {
    const success = vi.spyOn(toast, "success");
    const warning = vi.spyOn(toast, "warning");
    await working("mantis");
    await working("drax");
    vi.mocked(stopChat).mockImplementation(async (id) =>
      chatStore.getState().update(id, (state) => (id === "drax" ? withStopFailed(withStopAsked(state, `run-${id}`), `run-${id}`) : withStopAsked(state, `run-${id}`))),
    );
    await pauseAll(["mantis", "drax"]);
    expect(success).toHaveBeenCalledExactlyOnceWith(pausedText(1));
    expect(warning).toHaveBeenCalledExactlyOnceWith("1 agent could not be paused", { description: "Drax: still working, stop it from its card" });
    expect(pausedStore.getState().pausedAt.drax).toBeUndefined();
    success.mockRestore();
    warning.mockRestore();
  });

  it("gets the text as a message through the engine, never typed into a PTY", async () => {
    await chat("vision", "running", "idle");
    const onSent = vi.fn();
    expect(await sendToAgents(["vision"], "lance les tests", onSent)).toEqual({ sent: 1, skipped: [], waiting: [], unsuited: [], without: [], starting: [] });
    expect(sendChatLine).toHaveBeenCalledExactlyOnceWith("vision", "lance les tests");
    expect(calls).toEqual([]);
    expect(onSent).toHaveBeenCalledExactlyOnceWith("vision");
  });

  it("is told when nobody pressed, so that it asks nothing before a loop's words", async () => {
    await chat("vision", "running", "idle");
    expect((await sendToAgents(["vision"], "check the queue", undefined, [], { unattended: true })).sent).toBe(1);
    expect(sendChatLine).toHaveBeenCalledExactlyOnceWith("vision", "check the queue", { unattended: true });
  });

  it("gets a message's images as their paths, written before the text and joined by spaces", async () => {
    await chat("wasp", "running", "idle");
    const images = [String.raw`C:\cache\paste-1.png`, String.raw`"C:\Users\Jane Doe\paste-2.png"`];
    expect((await sendToAgents(["wasp"], "what is wrong here?", undefined, images)).sent).toBe(1);
    expect(sendChatLine).toHaveBeenCalledExactlyOnceWith("wasp", String.raw`C:\cache\paste-1.png "C:\Users\Jane Doe\paste-2.png" what is wrong here?`);
    expect(calls).toEqual([]);
  });

  it("takes words, not its CLI's /commands: it is counted as unsuited and nothing is sent", async () => {
    await chat("falcon", "running", "idle");
    await agent("batman", "claude", "running", "idle");
    expect(await sendToAgents(["falcon", "batman"], "/compact keep the plan")).toEqual({ sent: 1, skipped: [], waiting: [], unsuited: ["Falcon"], without: [], starting: [] });
    expect(sendChatLine).not.toHaveBeenCalled();
    expect(calls.map((c) => c.nodeId)).toEqual(["batman"]);
  });

  it("names a chat whose line did not reach the engine among the skipped, and does not tell onSent", async () => {
    await chat("hawk", "running", "idle");
    await chat("ant", "running", "idle");
    vi.mocked(sendChatLine).mockImplementation((id) => (id === "hawk" ? Promise.reject(new Error("not sent")) : Promise.resolve()));
    const onSent = vi.fn();
    expect(await sendToAgents(["hawk", "ant"], "go", onSent)).toEqual({ sent: 1, skipped: ["Hawk"], waiting: [], unsuited: [], without: [], starting: [] });
    expect(onSent.mock.calls).toEqual([["ant"]]);
    expect(calls).toEqual([]);
  });

  it("is named when stopped and left alone while it waits for an approval, like any agent", async () => {
    await chat("nova", "stopped");
    await chat("rocket", "running", "waiting");
    expect(await sendToAgents(["nova", "rocket"], "go")).toEqual({ sent: 0, skipped: ["Nova"], waiting: ["Rocket"], unsuited: [], without: [], starting: [] });
    expect(sendChatLine).not.toHaveBeenCalled();
  });
});
