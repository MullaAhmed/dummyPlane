// @vitest-environment happy-dom
/**
 * Two agents of two canvases, linked: through the tools' own handlers (`answer`), down to what is typed into the other's
 * terminal or handed to its chat. The queue of lines (`notify`) is the real one.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentChanged } from "@/agents/agentChanges";
import { linkElsewhere } from "@/agents/elsewhere/link";
import { addElsewhereLink, ELSEWHERE_LINKS_KEY, elsewhereLinksStore, loadElsewhereLinks, removeElsewhereLink } from "@/agents/elsewhere/links";
import { wakeFinished } from "@/agents/finishedStop";
import { markLaunching } from "@/agents/spawnFamily";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, rememberScene } from "@/canvas/sceneCache";
import { sendChatLine } from "@/engine/chatSession";
import { ptySendText } from "@/ipc/pty";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/ipc/pty", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/ipc/pty")>()), ptySendText: vi.fn(() => Promise.resolve()) }));
vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), sendChatLine: vi.fn(() => Promise.resolve()) }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => "secret screen"), freshText: vi.fn(() => ""), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), isLiveInRust: vi.fn(() => false) }));
vi.mock("@/agents/remoteControl", () => ({ remoteBusy: vi.fn(() => false) }));
vi.mock("@/agents/agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("@/agents/finishedStop", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/finishedStop")>()), wakeFinished: vi.fn() }));

type Result = { content: { text: string }[]; isError?: boolean };
const call = async (nodeId: string, name: string, args: Record<string, unknown> = {}) => {
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } })) as Result;
  return { text: result.content[0].text, refused: result.isError === true };
};

const create = (id: string, workspaceId: string, name: string, more: Record<string, unknown> = {}) =>
  nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "", ...more } } as never);
const run = (...ids: string[]) => ids.forEach((id) => terminalStatusStore.getState().set(id, { state: "running" }));
const links = () => elsewhereLinksStore.getState().links;
/** What reached a terminal, and what reached a chat. */
const typed = () => vi.mocked(ptySendText).mock.calls.map(([id, line]) => `${id}: ${line}`);
const chatted = () => vi.mocked(sendChatLine).mock.calls.map(([id, line]) => `${id}: ${line}`);

let saved: Record<string, unknown> = {};
const scene = [{ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "storm" }] as unknown as ExcalidrawElement[];
const updateScene = vi.fn();

beforeAll(async () => {
  mockIPC((command, args) => {
    const { key, value } = (args ?? {}) as { key?: string; value?: unknown };
    if (command === "get_setting") return saved[key ?? ""] ?? null;
    if (command === "set_setting") saved = { ...saved, [key ?? ""]: value };
    if (command === "projects_of_nodes") return {};
    return null;
  });
  // example-web is the project on screen, with two tabs; example-api was opened before, and its agents still run.
  projectsStore.setState({ view: "project", activeId: "web", projects: [{ id: "web", name: "example-web" }, { id: "api", name: "example-api" }] as never });
  workspacesStore.setState({ projectId: "web", activeId: "w1", workspaces: [{ id: "w1", projectId: "web", name: "Main", kind: "canvas" }, { id: "w2", projectId: "web", name: "Review", kind: "canvas" }] as never });
  workspaceProjectsStore.setState({ projectOf: { w1: "web", w2: "web", w3: "api" } });
  canvasStore.setState({ api: { getSceneElements: () => scene, getSceneElementsIncludingDeleted: () => scene, updateScene } as never });
  await create("storm", "w1", "Storm");
  await create("rogue", "w2", "Rogue");
  // A chat of the engine, in the other project.
  await create("loki", "w3", "Loki", { engine: { threadId: "t-loki", model: "m" } });
  await create("hulk", "w3", "Hulk");
  await create("sh", "w3", "Console", { agent: "shell" });
  await create("fury", "w3", "Fury", { decider: true });
  await nodesStore.getState().create("chef", { workspaceId: "w3", kind: "fleet", payload: { name: "Chef" } });
  rememberScene("w3", ["loki", "hulk", "sh", "fury"].map((id, i) => ({ ...createNodeElement("terminal", { x: i * 1000, y: 0 }), id })) as never, {} as never, {}, []);
  await loadElsewhereLinks();
});
beforeEach(() => {
  run("storm", "rogue", "loki", "hulk", "sh", "fury");
  elsewhereLinksStore.setState({ links: [], loaded: true, gone: new Set() });
  for (const mock of [ptySendText, sendChatLine, agentChanged, updateScene, wakeFinished]) vi.mocked(mock as never as ReturnType<typeof vi.fn>).mockClear();
});
afterEach(() => {
  agentActivityStore.setState({ activities: {} });
});

describe("a message between two projects", () => {
  it("reaches a chat from a terminal, and its answer the terminal, each naming the other's project", async () => {
    linkElsewhere("storm", "loki");
    // A chat takes its lines one after another: the link's own first.
    await vi.waitFor(() => expect(chatted()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.mocked(sendChatLine).mockClear();
    vi.mocked(ptySendText).mockClear();
    expect(await call("storm", "message_agent", { agent: "Loki", text: "Which field holds the order total?" })).toEqual({ text: expect.stringContaining("Sent to Loki"), refused: false });
    await vi.waitFor(() => expect(chatted()).toHaveLength(1));
    expect(chatted()).toEqual([expect.stringMatching(/^loki: \[dummyPlane\] Message from Storm, an agent of the project "example-web" linked to you .*: Which field holds the order total\?$/)]);
    expect(await call("loki", "message_agent", { agent: "storm", text: "total_cents, on /v2/orders." })).toEqual({ text: expect.stringContaining("Sent to Storm"), refused: false });
    expect(typed()).toEqual([expect.stringMatching(/^storm: \[dummyPlane\] Message from Loki, an agent of the project "example-api" linked to you .*: total_cents, on \/v2\/orders\.$/)]);
    // Both canvases show the exchange from the one link there is.
    expect(links()).toHaveLength(1);
    expect(links()[0].messages.map(({ from, text }) => [from, text])).toEqual([
      ["storm", "Which field holds the order total?"],
      ["loki", "total_cents, on /v2/orders."],
    ]);
  });

  it("writes neither scene, and is saved outside both", async () => {
    const before = cachedElements("w3");
    linkElsewhere("storm", "hulk");
    await call("storm", "message_agent", { agent: "Hulk", text: "Hello" });
    expect(updateScene).not.toHaveBeenCalled();
    expect(cachedElements("w3")).toBe(before);
    await vi.waitFor(() => expect((saved[ELSEWHERE_LINKS_KEY] as { links: { messages: unknown[] }[] }).links[0].messages).toHaveLength(1));
    expect(terminalOf(nodesStore.getState().nodes.hulk)).not.toHaveProperty("links");
  });

  it("goes between two tabs of one project, under the tab's name", async () => {
    linkElsewhere("storm", "rogue");
    vi.mocked(ptySendText).mockClear();
    await call("rogue", "message_agent", { agent: "Storm", text: "Ready for a look" });
    expect(typed()).toEqual([expect.stringContaining('Message from Rogue, an agent of the tab "Review" of your project linked to you')]);
  });

  it("stops with the link: neither end reaches the other once it is taken away", async () => {
    const link = linkElsewhere("storm", "loki")!;
    removeElsewhereLink(link.id);
    vi.mocked(sendChatLine).mockClear();
    vi.mocked(ptySendText).mockClear();
    for (const [from, to] of [
      ["storm", "Loki"],
      ["loki", "Storm"],
    ]) {
      expect((await call(from, "message_agent", { agent: to, text: "Still there?" })).refused).toBe(true);
    }
    expect([...typed(), ...chatted()]).toEqual([]);
  });
});

describe("what such a link does not give", () => {
  it("is listed with its project, under the link's id and never the other's node, whose terminal read_node would read by it", async () => {
    const link = linkElsewhere("storm", "loki")!;
    expect(JSON.parse((await call("storm", "linked_agents")).text)).toEqual([{ name: "Loki", id: link.id, state: "idle", relation: "elsewhere", project: "example-api" }]);
    expect(JSON.parse((await call("loki", "linked_agents")).text)).toEqual([{ name: "Storm", id: link.id, state: "idle", relation: "elsewhere", project: "example-web" }]);
    // By that id too.
    expect((await call("storm", "message_agent", { agent: link.id, text: "Hi" })).refused).toBe(false);
  });

  it("neither reads the other's terminal, nor hands it a card, nor acts in it", async () => {
    linkElsewhere("storm", "hulk");
    vi.mocked(ptySendText).mockClear();
    const read = await call("storm", "read_agent", { agent: "Hulk" });
    expect(read).toEqual({ text: expect.stringContaining("exchange messages only"), refused: true });
    expect(read.text).not.toContain("secret screen");
    expect(await call("storm", "message_agent", { agent: "Hulk", text: "Take this", card: "Fix the login" })).toEqual({ text: expect.stringContaining("a card goes only to an agent of the board's own canvas"), refused: true });
    for (const [tool, args] of [
      ["run_command", { command: "/clear" }],
      ["answer_dialog", {}],
      ["close_agent", {}],
    ] as const) {
      expect((await call("storm", tool, { agent: "Hulk", ...args })).refused).toBe(true);
    }
    expect(typed()).toEqual([]);
  });

  it("gives no new work to a sub-agent that reported, and wakes none that would take a seat", async () => {
    linkElsewhere("storm", "hulk");
    vi.mocked(ptySendText).mockClear();
    nodesStore.getState().update("hulk", { spawnedBy: "loki", lastReport: { status: "done", summary: "Done." } } as never);
    expect(await call("storm", "message_agent", { agent: "Hulk", text: "One more thing" })).toEqual({ text: expect.stringContaining("Hulk has reported"), refused: true });
    nodesStore.getState().update("hulk", { lastReport: undefined, stoppedIdle: true, sessionId: "s-hulk", launchMode: "resume" } as never);
    terminalStatusStore.getState().set("hulk", { state: "stopped" });
    expect((await call("storm", "message_agent", { agent: "Hulk", text: "One more thing" })).refused).toBe(true);
    expect(wakeFinished).not.toHaveBeenCalled();
    expect(typed()).toEqual([]);
    nodesStore.getState().update("hulk", { spawnedBy: undefined, stoppedIdle: undefined, sessionId: undefined } as never);
  });
});

describe("when the other does not run", () => {
  it("refuses a message to one that runs a mission since it was linked", async () => {
    linkElsewhere("storm", "hulk");
    vi.mocked(ptySendText).mockClear();
    nodesStore.getState().update("hulk", { role: "manager", fleet: "chef" } as never);
    expect(await call("storm", "message_agent", { agent: "Hulk", text: "Hello" })).toEqual({ text: expect.stringContaining("Hulk runs a mission now"), refused: true });
    expect(JSON.parse((await call("storm", "linked_agents")).text)[0]).toMatchObject({ name: "Hulk", state: "runs a mission" });
    expect(typed()).toEqual([]);
    nodesStore.getState().update("hulk", { role: undefined, fleet: undefined } as never);
  });

  it("wakes one that sleeps, and sends once its session is up", async () => {
    linkElsewhere("storm", "hulk");
    vi.mocked(ptySendText).mockClear();
    nodesStore.getState().update("hulk", { stoppedIdle: true, sessionId: "0b0e5f6e-0000-4000-8000-000000000001" } as never);
    terminalStatusStore.getState().set("hulk", { state: "stopped" });
    let up: (ready: boolean) => void = () => undefined;
    vi.mocked(wakeFinished).mockReturnValueOnce(new Promise((resolve) => (up = resolve)));
    expect(await call("storm", "message_agent", { agent: "Hulk", text: "Are you there?" })).toEqual({ text: expect.stringContaining("Hulk was asleep"), refused: false });
    expect(typed()).toEqual([]);
    run("hulk");
    up(true);
    await vi.waitFor(() => expect(typed()).toEqual([expect.stringContaining("Are you there?")]));
    expect(links()[0].messages).toHaveLength(1);
    nodesStore.getState().update("hulk", { stoppedIdle: undefined, sessionId: undefined } as never);
  });

  it.each([
    ["stopped", () => terminalStatusStore.getState().set("hulk", { state: "stopped" }), "Hulk is stopped"],
    ["quit to its shell", () => agentActivityStore.setState({ activities: { hulk: { activity: "idle", since: 1, left: true } } }), "Hulk is stopped"],
    ["still starting", () => markLaunching("hulk", true), "Hulk is still starting"],
  ])("refuses a message to one %s, with the reason", async (_state, make, why) => {
    linkElsewhere("storm", "hulk");
    vi.mocked(ptySendText).mockClear();
    make();
    expect(await call("storm", "message_agent", { agent: "Hulk", text: "Hello" })).toEqual({ text: expect.stringContaining(why), refused: true });
    markLaunching("hulk", false);
    expect(typed()).toEqual([]);
  });

  it("says which project to open when the other's was not opened yet, and that a removed project is gone", async () => {
    const end = (nodeId: string, workspaceId: string, projectId: string, name: string) => ({ nodeId, workspaceId, projectId, name, agent: "claude" as const });
    elsewhereLinksStore.setState({ links: [{ id: "l1", ends: [end("storm", "w1", "web", "Storm"), end("thor", "w9", "api", "Thor")], messages: [], offsets: {} }] });
    expect(JSON.parse((await call("storm", "linked_agents")).text)[0]).toMatchObject({ name: "Thor", state: "project not opened", project: "example-api" });
    expect(await call("storm", "message_agent", { agent: "Thor", text: "Hello" })).toEqual({ text: expect.stringContaining("The user opens example-api once"), refused: true });
    elsewhereLinksStore.setState({ gone: new Set(["thor"]) });
    expect((await call("storm", "message_agent", { agent: "Thor", text: "Hello" })).text).toContain("Thor was closed");
    const { projects } = projectsStore.getState();
    projectsStore.setState({ projects: projects.filter((p) => p.id !== "api") });
    expect((await call("storm", "message_agent", { agent: "Thor", text: "Hello" })).text).toContain("Thor's project was removed");
    projectsStore.setState({ projects });
  });
});

/** Whether a text gives the node id `id` (ids are lower case here, names capitalised). */
const givesId = (text: string, id: string) => new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(text);

describe("link_agent to another project", () => {
  it.each([
    ["its id", "loki", "only the user links agents of two projects"],
    ["its dummyplane:// link", "dummyplane://terminal/loki", "only the user links agents of two projects"],
    ["its name", "Loki", 'No agent "Loki" on your canvas'],
  ])("is refused by %s: only the user links two projects' agents, with + Link", async (_how, agent, why) => {
    vi.mocked(sendChatLine).mockClear();
    const refused = await call("storm", "link_agent", { agent });
    expect(refused).toEqual({ text: expect.stringContaining(why), refused: true });
    expect(refused.text).toContain("+ Link");
    expect(givesId(refused.text, "loki")).toBe(false);
    expect(links()).toEqual([]);
    expect([...typed(), ...chatted()]).toEqual([]);
    expect(agentChanged).not.toHaveBeenCalled();
    // Nor does the other end link itself back.
    expect((await call("loki", "link_agent", { agent: "storm" })).refused).toBe(true);
    expect(links()).toEqual([]);
  });

  it("leaves a link the user made with + Link to the two, both ways", async () => {
    linkElsewhere("storm", "loki");
    expect((await call("storm", "link_agent", { agent: "loki" })).text).toContain("Already linked to Loki");
    expect((await call("loki", "message_agent", { agent: "Storm", text: "Hi" })).refused).toBe(false);
  });

  it("gives no id of an agent of another canvas in a refusal, whatever the name fits", async () => {
    await create("fury-2", "w2", "Fury", { decider: true });
    await create("twin-a", "w2", "Twin");
    await create("twin-b", "w3", "Twin");
    run("fury-2", "twin-a", "twin-b");
    for (const agent of ["Fury", "Twin", "twin"]) {
      const refused = await call("storm", "link_agent", { agent });
      expect(refused.refused).toBe(true);
      for (const id of ["fury", "fury-2", "twin-a", "twin-b", "loki", "hulk"]) expect(givesId(refused.text, id), `${agent}: ${id}`).toBe(false);
    }
    expect(links()).toEqual([]);
    for (const id of ["fury-2", "twin-a", "twin-b"]) nodesStore.getState().close(id);
  });
});

describe("link_agent to another tab of its project", () => {
  it.each([
    ["its id", "rogue"],
    ["its dummyplane:// link", "dummyplane://terminal/rogue"],
  ])("links by %s, tells the other, and tells the user with an Undo", async (_how, agent) => {
    vi.mocked(ptySendText).mockClear();
    const linked = await call("storm", "link_agent", { agent });
    expect(linked).toEqual({ text: expect.stringContaining('Linked to Rogue, an agent of the tab "Review" of your project'), refused: false });
    expect(typed()).toEqual([expect.stringMatching(/^rogue: \[dummyPlane\] Storm \(.*\), an agent of the tab "Main" of your project, linked itself to you/)]);
    expect(givesId(typed()[0].slice("rogue: ".length), "storm")).toBe(false);
    const [change] = vi.mocked(agentChanged).mock.calls[0];
    expect(change).toMatchObject({ agentId: "storm", workspaceId: "w1", text: { who: "Storm", what: "Rogue", did: "linked itself to it, in Review" } });
    expect((await call("rogue", "message_agent", { agent: "Storm", text: "Hi" })).refused).toBe(false);
    expect((await call("storm", "link_agent", { agent })).text).toContain("Already linked to Rogue");
    expect(links()).toHaveLength(1);
    expect(change.undo!()).toEqual({ done: true });
    expect(links()).toEqual([]);
  });

  it("is refused by a bare name, as one of this canvas's", async () => {
    const refused = await call("storm", "link_agent", { agent: "Rogue" });
    expect(refused).toEqual({ text: expect.stringContaining('No agent "Rogue" on your canvas'), refused: true });
    expect(refused.text).toContain("by its dummyplane:// link or its id only");
    expect(givesId(refused.text, "rogue")).toBe(false);
    expect(links()).toEqual([]);
  });

  it("is a chat's to call too, for a terminal", async () => {
    await create("vision", "w2", "Vision", { engine: { threadId: "t-vision", model: "m" } });
    run("vision");
    // Its own canvas is read: link_agent asks it.
    rememberScene("w2", [{ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "vision" }] as never, {} as never, {}, []);
    vi.mocked(ptySendText).mockClear();
    expect((await call("vision", "link_agent", { agent: "storm" })).text).toContain('Linked to Storm, an agent of the tab "Main" of your project');
    expect(typed()).toEqual([expect.stringMatching(/^storm: \[dummyPlane\] Vision \(.*\), an agent of the tab "Review" of your project, linked itself to you/)]);
    nodesStore.getState().close("vision");
  });

  it.each([
    ["a Decider", "fury-3", { decider: true }],
    ["a plain shell", "sh-3", { agent: "shell" }],
  ])("never links to %s", async (_what, id, more) => {
    await create(id, "w2", "Other", more);
    run(id);
    expect((await call("storm", "link_agent", { agent: id })).refused).toBe(true);
    expect(links()).toEqual([]);
    nodesStore.getState().close(id);
  });

  it("does not link to one that takes no message now", async () => {
    terminalStatusStore.getState().set("rogue", { state: "stopped" });
    expect(await call("storm", "link_agent", { agent: "rogue" })).toEqual({ text: expect.stringContaining('Rogue, in the tab "Review" of your project, takes no message now'), refused: true });
    expect(links()).toEqual([]);
  });

  it("makes no link over saved ones that were not read", async () => {
    elsewhereLinksStore.setState({ loaded: false });
    expect(addElsewhereLink("storm", "loki")).toBeNull();
    await vi.waitFor(() => expect(elsewhereLinksStore.getState().loaded).toBe(true));
  });
});
