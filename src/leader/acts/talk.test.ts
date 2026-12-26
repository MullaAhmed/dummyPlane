// @vitest-environment happy-dom
/** Messages and answers from a browser, to a chat of a project the window does not show, through the engine's own calls. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { forgetScene } from "@/canvas/sceneCache";
import { forgetReadProjects } from "@/engine/cardsAnywhere";
import { closeChat } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { FakeConnection } from "@/engine/ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "@/engine/supervisor";
import type { ActArgs, ActName, Acted, Asked } from "@/follower/actWire";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { runAct } from "./all";
import { actMessages as t } from "./messages";
import { createActs, type Browser } from "./run";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown, toasts: [] as string[] }));
vi.mock("sonner", () => ({ toast: Object.assign(() => undefined, { info: (words: string) => mocks.toasts.push(words), error: () => undefined, warning: () => undefined, dismiss: () => undefined }) }));
vi.mock("@/engine/link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("@/engine/engine", async (original) => ({ ...(await original<object>()), ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), chatKit: () => Promise.resolve("dp-1") }));
vi.mock("@/ipc/engine", async (original) => ({ ...(await original<object>()), engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));

const LAPTOP: Browser = { id: "d1", name: "Chrome on Windows" };
const TABLET: Browser = { id: "d2", name: "Safari on iPad" };
const OPEN = GUARD_MARKER.slice(0, -1);
const payload = (name: string, more: object) => JSON.stringify({ title: "", name, agent: "claude", cwd: "C:/web", shell: "default", command: "", ...more });
const project = (id: string) => ({ id, name: id, path: `C:/${id}`, lastOpenedAt: 0, missing: false }) as Project;

let connection: FakeConnection;
let sent: Record<string, unknown>[];
let answers: Acted[];
let acts: ReturnType<typeof createActs>;
let ids = 0;

/** Asks for an act, and how it ended. */
async function ask<Name extends ActName>(act: Name, args: ActArgs[Name], browser = LAPTOP): Promise<Acted> {
  const id = `act-${++ids}`;
  await acts.heard(1, browser, id, { act, args } as Asked);
  return answers.findLast((one) => one.acted === id)!;
}
const refused = (why: string) => expect.objectContaining({ state: "refused", why }) as Acted;
const commands = (type: string) => sent.filter((one) => one.type === type);

/** Each case has requests of its own, as the engine has. */
const pending = (id: string, kind: string) => ({ id, kind, status: "pending", responseCapability: { type: "live" }, nativeRequestRef: { nativeId: `call-${id}` } });
const GUARDED = { runtimeRequests: [pending("g", "command")], turnItems: [{ id: "ig", type: "approval_request", requestId: "g", prompt: "rm -rf ../other", reason: `${OPEN}:call-g] A delete outside the folder` }] };
const ORDINARY = { runtimeRequests: [pending("r", "command")], turnItems: [{ id: "ir", type: "approval_request", requestId: "r", prompt: "npm test" }] };
const QUESTION = {
  runtimeRequests: [pending("q", "user_input")],
  turnItems: [{ id: "iq", type: "user_input_request", requestId: "q", questions: [{ id: "which", header: "", question: "Which?", options: [{ label: "One" }, { label: "Two" }], allowCustomAnswer: false }] }],
};

/** The engine's thread as it stands from here on. */
let projection: object;
beforeEach(async () => {
  Object.assign(mocks, { toasts: [] });
  sent = [];
  answers = [];
  projection = {};
  connection = new FakeConnection();
  vi.spyOn(connection, "call").mockImplementation(((tag: string, args: Record<string, unknown>) => {
    if (tag === "orchestration.dispatchCommand") sent.push(args);
    return Promise.resolve({});
  }) as never);
  const stream = connection.stream.bind(connection);
  vi.spyOn(connection, "stream").mockImplementation(((tag: string, args: unknown, on: (item: unknown) => void) => {
    const made = stream(tag, args as never, on as never);
    if (tag === "orchestration.subscribeThread") connection.streams.at(-1)!.give({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1", projectId: "project-1" }, ...projection } });
    return made;
  }) as never);
  mocks.link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });

  const rows = [
    { id: "bea", kind: "terminal", payloadJson: payload("Bea", { engine: { threadId: "t1", model: "m", mode: "auto", launched: true } }) },
    { id: "cli", kind: "terminal", payloadJson: payload("Cli", { sessionId: "s" }) },
    { id: "board", kind: "kanban", payloadJson: JSON.stringify({ title: "b", columns: [], cards: {} }) },
  ];
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as { projectId: string; id: string };
    if (cmd === "list_workspaces") return [{ id: `${args.projectId}1`, projectId: args.projectId, name: "One", position: 0, pantheon: null, kind: "canvas", folder: null }];
    if (cmd === "agent_nodes") return args.projectId === "b" ? rows.slice(0, 2).map((row) => ({ ...row, workspaceId: "b1" })) : [];
    if (cmd === "list_closed_workspaces") return [];
    if (cmd === "load_workspace") return { elementsJson: "[]", appStateJson: null, files: [], nodes: args.id === "b1" ? rows : [] };
    return null;
  });
  for (const id of ["a1", "b1"]) forgetScene(id);
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  forgetReadProjects();
  projectsStore.setState({ projects: [project("a"), project("b")], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  acts = createActs({ epoch: "run-1", run: runAct, say: (_, acted) => answers.push(acted) });
});
afterEach(() => {
  closeChat("bea");
  (mocks.link as EngineSupervisor).release();
  chatStore.setState({ chats: {}, links: {} } as never);
  clearMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a message from a browser", () => {
  it("reaches the chat as the person's, under the act's id, and the window says who sent it and stays where it is", async () => {
    expect(await ask("message", { nodeId: "bea", text: "Go on" })).toMatchObject({ state: "done" });
    expect(commands("message.dispatch")).toEqual([expect.objectContaining({ threadId: "t1", text: "Go on", createdBy: "user", messageId: `act-${ids}`, commandId: `act-${ids}` })]);
    expect(mocks.toasts).toEqual([t.told.message("Chrome on Windows", "Bea")]);
    expect(workspacesStore.getState()).toMatchObject({ projectId: "a", activeId: "a1" });
  });

  it("goes to no terminal, whose Enter could answer the delete guard, and to nothing that is no agent", async () => {
    expect(await ask("message", { nodeId: "cli", text: "y" })).toEqual(refused(t.terminalLater));
    expect(await ask("message", { nodeId: "board", text: "y" })).toEqual(refused(t.gone));
    expect(await ask("message", { nodeId: "nobody", text: "y" })).toEqual(refused(t.gone));
    expect(await ask("message", { nodeId: "bea", text: "  " })).toEqual(refused(t.empty));
    expect(sent).toEqual([]);
  });

  it("takes the place of an ordinary approval, and never of the guard's", async () => {
    projection = ORDINARY;
    expect(await ask("message", { nodeId: "bea", text: "Not that" })).toMatchObject({ state: "done" });
    expect(sent.map((one) => [one.type, one.decision])).toEqual([["runtime-request.respond", "decline"], ["message.dispatch", undefined]]);
    closeChat("bea");
    sent = [];
    projection = GUARDED;
    expect(await ask("message", { nodeId: "bea", text: "Not that" })).toEqual(refused(t.guarded));
    expect(commands("runtime-request.respond").concat(commands("message.dispatch"))).toEqual([]);
  });
});

describe("an answer from a browser", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true }));
  afterEach(() => vi.advanceTimersByTime(10_000));

  const allow = { nodeId: "bea", threadId: "t1", requestId: "r", decision: "accept" } as const;

  it("reaches the agent that asked", async () => {
    projection = ORDINARY;
    expect(await ask("approve", allow)).toMatchObject({ state: "done" });
    expect(sent).toEqual([expect.objectContaining({ type: "runtime-request.respond", threadId: "t1", requestId: "r", decision: "accept" })]);
    expect(mocks.toasts).toEqual([t.told.allowed("Chrome on Windows", "Bea")]);
  });

  it("is never one to the delete guard, by a Yes, a No or for the chat", async () => {
    projection = GUARDED;
    for (const decision of ["accept", "acceptForSession", "decline"] as const) expect(await ask("approve", { ...allow, requestId: "g", decision })).toEqual(refused(t.guarded));
    expect(sent).toEqual([]);
  });

  it("counts from the first of two browsers that press at once", async () => {
    projection = ORDINARY;
    const both = await Promise.all([ask("approve", allow), ask("approve", { ...allow, decision: "decline" }, TABLET)]);
    expect(both.map((one) => one.state)).toEqual(["done", "refused"]);
    expect(sent).toHaveLength(1);
  });

  it("is refused for what does not wait, and for another thread's", async () => {
    projection = ORDINARY;
    expect(await ask("approve", { ...allow, requestId: "gone" })).toEqual(refused(t.answered));
    expect(await ask("approve", { ...allow, threadId: "t9" })).toEqual(refused(t.answered));
    expect(sent).toEqual([]);
  });

  it("to a question is one of its choices where it takes no other, or none at all", async () => {
    projection = QUESTION;
    const answer = { nodeId: "bea", threadId: "t1", requestId: "q" };
    expect(await ask("reply", { ...answer, answers: { which: "Three" } })).toEqual(refused(t.notItsAnswer));
    expect(await ask("reply", { ...answer, answers: { other: "One" } })).toEqual(refused(t.notItsAnswer));
    expect(await ask("reply", { ...answer, answers: { which: "Two" } })).toMatchObject({ state: "done" });
    expect(await ask("reply", { ...answer, answers: null })).toEqual(refused(t.answered));
    // Still there long after: the engine had it lapse, or asks again.
    vi.advanceTimersByTime(10_000);
    expect(await ask("reply", { ...answer, answers: null })).toMatchObject({ state: "done" });
    expect(sent.map(({ type, answers: given }) => [type, given])).toEqual([["runtime-request.respond", { which: "Two" }], ["thread.user-input.dismiss", undefined]]);
  });
});
