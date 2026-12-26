// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { isShowOutput, outputsFor, wordsIn } from "./outputs";

const spies = vi.hoisted(() => ({ call: vi.fn(), notify: vi.fn(), openUrl: vi.fn(() => Promise.resolve()), openOutputTab: vi.fn(), showOnCanvas: vi.fn(), invoke: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/sessions", () => ({ connected: async () => ({ call: spies.call }) }));
vi.mock("@/canvas/sceneCache", () => ({ loadScene: async () => ({}) }));
vi.mock("@/mission/events", () => ({ notify: spies.notify }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: spies.openUrl }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: spies.invoke }));
vi.mock("@/nodes/output/outputTabs", () => ({ openOutputTab: spies.openOutputTab }));
vi.mock("../chatViewStore", () => ({ showOnCanvas: spies.showOnCanvas }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn() }) }));

const UI = 'root = Stack([b, i])\nb = Button("Fix them", @ToAssistant("Fix the \\"three\\" tests"))\ni = Image("D:/shots/a.png", "A")';
const agent = { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Hulk", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "thread", model: "m", launched: true } } } as unknown as NodeRecord;
const output = (source = "hulk") => ({ workspaceId: "w", kind: "output", payload: { title: "Test run", source, ui: UI, updatedAt: 5 } }) as unknown as NodeRecord;
const answer = (id: string) => ({ item: { toolName: "mcp__dummyplane__show_output", status: "completed", output: [{ type: "text", text: `Shown as ${id} (dummyplane://output/${id}). More.` }] } });

type Said = { items: Record<string, string | null>; unread: string[]; outputs: Record<string, { gone?: true; title?: string; from?: string; sent?: string[]; hears?: boolean }> };
let told: Said[] = [];
let page: ReturnType<typeof outputsFor>;
let n = 0;
/** A call's id of its own in each test: what a call made is kept for good. */
const item = () => `item-${(n += 1)}`;

beforeEach(() => {
  told = [];
  Object.values(spies).forEach((spy) => spy.mockClear());
  workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
  nodesStore.setState({ nodes: { hulk: agent, thor: agent, one: output() } });
  terminalStatusStore.getState().set("hulk", { state: "running" });
  page = outputsFor((message) => void told.push(message as Said), () => "hulk");
});
afterEach(() => page.stop());

async function shown(id = "one") {
  const call = item();
  spies.call.mockResolvedValueOnce(answer(id));
  page.asked({ threadId: "thread", items: [call] });
  await vi.waitFor(() => expect(told).toHaveLength(1));
  return call;
}

describe("the outputs of a chat, told to its page", () => {
  it("names what a call made and tells the output as its node holds it", async () => {
    const call = await shown();
    expect(told[0]!.items).toEqual({ [call]: "one" });
    expect(told[0]!.outputs.one).toMatchObject({ title: "Test run", ui: UI, hears: true, sent: [] });
    expect(told[0]!.outputs.one!.from).toBeUndefined();
  });

  it("tells a change of it, a deletion, and nothing when another node changes", async () => {
    await shown();
    nodesStore.getState().update("one", { title: "Again" });
    await vi.waitFor(() => expect(told.at(-1)!.outputs.one).toMatchObject({ title: "Again" }));
    const count = told.length;
    nodesStore.getState().update("hulk", { title: "Other" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(told).toHaveLength(count);
    nodesStore.setState(({ nodes: { one: _, ...rest } }) => ({ nodes: rest }));
    await vi.waitFor(() => expect(told.at(-1)!.outputs.one).toEqual({ gone: true }));
  });

  it("says a refused call made none, and a call it could not read is asked again", async () => {
    const [refused, unread] = [item(), item()];
    spies.call.mockResolvedValueOnce({ item: { toolName: "mcp__dummyplane__show_output", status: "failed", output: "dummyplane://output/one" } }).mockRejectedValueOnce(new Error("cut"));
    page.asked({ threadId: "thread", items: [refused, unread] });
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]).toMatchObject({ items: { [refused]: null }, unread: [unread], outputs: {} });
  });

  it("takes the word of no other tool", async () => {
    const call = item();
    spies.call.mockResolvedValueOnce({ item: { toolName: "Bash", status: "completed", output: "dummyplane://output/one" } });
    page.asked({ threadId: "thread", items: [call] });
    await vi.waitFor(() => expect(told).toHaveLength(1));
    expect(told[0]!.items).toEqual({ [call]: null });
    expect(isShowOutput("mcp__notdummyplane__show_output")).toBe(false);
  });
});

describe("a press in a block does what it does on the canvas, and no more", () => {
  it("sends a button's own words to the agent that showed it, once, and both views read Sent", async () => {
    await shown();
    page.pressed({ id: "one", press: "send", message: 'Fix the "three" tests', label: "Fix them" });
    expect(spies.notify).toHaveBeenCalledExactlyOnceWith("hulk", expect.stringContaining('Fix the "three" tests'));
    await vi.waitFor(() => expect(told.at(-1)!.outputs.one?.sent).toEqual(['Fix them\u0000Fix the "three" tests']));
  });

  it("sends no words the program does not hold, nor any while the agent is not running", async () => {
    await shown();
    page.pressed({ id: "one", press: "send", message: "Delete everything", label: "Fix them" });
    terminalStatusStore.getState().set("hulk", { state: "stopped" });
    page.pressed({ id: "one", press: "send", message: 'Fix the "three" tests', label: "Fix them" });
    expect(spies.notify).not.toHaveBeenCalled();
  });

  it("acts on an output this page was told of alone", () => {
    for (const press of ["tab", "canvas", "send", "link", "image"]) page.pressed({ id: "one", press, message: "Fix them", label: "Fix them", url: "https://example.com", path: "D:/shots/a.png", ask: 1 });
    expect([spies.openOutputTab, spies.showOnCanvas, spies.notify, spies.openUrl, spies.invoke].map((spy) => spy.mock.calls.length)).toEqual([0, 0, 0, 0, 0]);
  });

  it("opens http(s) links alone, and reads only an image the program names", async () => {
    await shown();
    page.pressed({ id: "one", press: "link", url: "file:///C:/Windows" });
    page.pressed({ id: "one", press: "link", url: "https://example.com/a" });
    expect(spies.openUrl).toHaveBeenCalledExactlyOnceWith("https://example.com/a");
    page.pressed({ id: "one", press: "image", path: "D:/secret.png", ask: 1 });
    expect(told.at(-1)).toEqual({ dp: "outputImage", ask: 1, refused: "invalidInput" });
    expect(spies.invoke).not.toHaveBeenCalled();
    spies.invoke.mockResolvedValueOnce([0, 1]);
    page.pressed({ id: "one", press: "image", path: "D:/shots/a.png", ask: 2 });
    await vi.waitFor(() => expect(told.at(-1)).toEqual({ dp: "outputImage", ask: 2, frame: [0, 1] }));
  });
});

it("reads the texts of a program as the kit does", () => {
  expect([...wordsIn('a = Text("one \\"two\\"\\nthree")\nb = Text(" four ")')]).toEqual(['one "two"\nthree', "four"]);
});
