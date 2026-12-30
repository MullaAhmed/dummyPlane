// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import type { NativeBrowserEvent, NativeCdpEvent, NativeTab } from "@/ipc/nativeBrowser";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { pace, parseKey, resetBrowserTools, tiedScript } from "./browserTools";
import { renderSnapshot, type AxNode } from "./browserSnapshot";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agentPresets/launch", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agentPresets/launch")>()), projectOfNode: vi.fn(() => Promise.resolve("p1")) }));

// ---- The browser, mocked ---------------------------------------------------------------------------------------

type CdpCall = { tabId: string; method: string; params: Record<string, unknown>; session?: string; ticket?: string };
const cdpCalls: CdpCall[] = [];
let cdpImpl: (call: CdpCall) => unknown = () => ({});
let cdpHandler: ((e: NativeCdpEvent) => void) | undefined;
let browserHandler: ((e: NativeBrowserEvent) => void) | undefined;
let available = true;
let tabsOf: NativeTab[] = [];

const nb = vi.hoisted(() => ({
  nativeOpen: vi.fn(),
  nativeTabs: vi.fn(),
  nativeAgentTabs: vi.fn(),
  nativeCdp: vi.fn(),
  nativeCdpSubscribe: vi.fn(),
  nativePlace: vi.fn(),
  nativeDialog: vi.fn(),
  nativeNavigate: vi.fn(),
  nativeHistory: vi.fn(),
  nativeLock: vi.fn(),
  nativeTicket: vi.fn(),
  nativeFrameAllowed: vi.fn(),
  nativeClose: vi.fn(),
  nativeBrowserAvailable: vi.fn(),
}));
vi.mock("@/ipc/nativeBrowser", () => ({
  ...nb,
  onNativeCdp: vi.fn(async (f: (e: NativeCdpEvent) => void) => {
    cdpHandler = f;
    return () => undefined;
  }),
  onNativeBrowser: vi.fn(async (f: (e: NativeBrowserEvent) => void) => {
    browserHandler = f;
    return () => undefined;
  }),
}));

const tab = (patch: Partial<NativeTab> = {}): NativeTab => ({
  tabId: "tab1",
  threadId: "t-ada",
  url: "https://example.com/",
  title: "Example",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  openedByAgent: true,
  mode: "parked",
  ...patch,
});

const call = async (nodeId: string, name: string, args: Record<string, unknown> = {}) => {
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args, _meta: { "claudecode/toolUseId": "toolu_t" } } })) as { content: ({ type: string; text?: string; data?: string; mimeType?: string })[]; isError?: boolean };
  return { text: result.content.map((c) => c.text ?? `<${c.type}>`).join("\n"), content: result.content, refused: result.isError === true };
};
const calls = (method: string) => cdpCalls.filter((c) => c.method === method);
const sends = (event: NativeCdpEvent) => cdpHandler?.(event);

/** A page of the top frame with a button, and an iframe (session "fr1") that holds a link. */
const TOP: AxNode[] = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Example" }, childIds: ["2", "3", "5"], backendDOMNodeId: 1 },
  { nodeId: "2", role: { value: "heading" }, name: { value: "Welcome" }, properties: [{ name: "level", value: { value: 1 } }], childIds: ["9"], backendDOMNodeId: 20 },
  { nodeId: "9", role: { value: "StaticText" }, name: { value: "Welcome" }, parentId: "2", backendDOMNodeId: 29 },
  { nodeId: "3", role: { value: "button" }, name: { value: "Go" }, backendDOMNodeId: 30 },
  { nodeId: "5", role: { value: "Iframe" }, name: { value: "" }, childIds: [], backendDOMNodeId: 50 },
];
const FRAME: AxNode[] = [
  { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Inner" }, childIds: ["2"], backendDOMNodeId: 100 },
  { nodeId: "2", role: { value: "link" }, name: { value: "Pay" }, properties: [{ name: "url", value: { value: "https://pay.example/x" } }], backendDOMNodeId: 120, parentId: "1" },
];
const quad = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y + h, x, y + h];

/** The page's document as the host marks it, and the origin the guard judged the call on. */
const doc = { origin: "https://example.com", mark: "m1", judged: "https://example.com" as string | null, allowedFrames: [] as string[], frameOrigin: "https://pay.example", frameMark: "f1" };
/** The tool's reads of the document's mark: answered from `doc`, and not counted among the page's calls. */
const markRead = (call: CdpCall): { result: { value: unknown } } | undefined => {
  const { method, params } = call;
  if (method !== "Runtime.evaluate") return undefined;
  const inFrame = call.session !== undefined;
  if (params.expression === "({o:location.origin,d:window.__dpDoc})") return { result: { value: inFrame ? { o: doc.frameOrigin, d: doc.frameMark } : { o: doc.origin, d: doc.mark } } };
  if (String(params.expression).startsWith("window.__dpDoc===")) return { result: { value: params.expression === `window.__dpDoc===${JSON.stringify(inFrame ? doc.frameMark : doc.mark)}` } };
  return undefined;
};
/** Where frames stand, as the browser says (F-1): the frame owners on the top page, and what a point lands on. */
const where = {
  owners: [] as { backendNodeId: number; frameId: string }[],
  hits: {} as Record<string, { backendNodeId: number; frameId: string }>,
  frameOf: {} as Record<number, string>,
};
/** The tool's reads of where frames stand: answered from `where`, and not counted among the page's calls. */
const frameRead = (call: CdpCall): unknown => {
  const { method, session, params } = call;
  if (method === "Page.getFrameTree")
    return { frameTree: session === undefined ? { frame: { id: "TOP", securityOrigin: doc.origin } } : { frame: { id: "FRAME1", securityOrigin: doc.frameOrigin } } };
  if (method === "DOM.getDocument") return { root: { backendNodeId: 1, children: session === undefined ? where.owners : [] } };
  if (method === "DOM.getNodeForLocation") return where.hits[session ?? "top"] ?? {};
  if (method === "DOM.describeNode") return { node: { frameId: where.frameOf[params.backendNodeId as number] } };
  return undefined;
};
const page = (call: CdpCall): unknown => {
  const { method, session, params } = call;
  if (method === "Accessibility.getFullAXTree") return { nodes: session === "fr1" ? FRAME : TOP };
  if (method === "DOM.getFrameOwner") return { backendNodeId: 50 };
  if (method === "DOM.getBoxModel") {
    const id = params.backendNodeId as number;
    if (id === 30 && !session) return { model: { content: quad(100, 200, 40, 20), width: 40, height: 20 } };
    if (id === 50 && !session) return { model: { content: quad(300, 400, 500, 300), width: 500, height: 300 } };
    if (id === 120 && session === "fr1") return { model: { content: quad(10, 20, 30, 10), width: 30, height: 10 } };
    throw { message: "Could not find node with given id" };
  }
  return {};
};

const attachFrame = () =>
  sends({ tabId: "tab1", method: "Target.attachedToTarget", params: { sessionId: "fr1", targetInfo: { targetId: "FRAME1", type: "iframe", url: "https://pay.example/" } } });

const snapshotText = async () => (await call("ada", "browser_snapshot", { tabId: "tab1" })).text;

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
  projectsStore.setState({ projects: [{ id: "p1", path: "C:/proj", name: "proj", lastOpenedAt: 1, missing: false }] as never });
  const make = (id: string, engine?: { threadId: string; model: string }) =>
    nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: id, agent: "claude", cwd: "C:/proj/sub", shell: "default", command: "", ...(engine ? { engine } : {}) } });
  await make("ada", { threadId: "t-ada", model: "m" });
  await make("bea", { threadId: "t-bea", model: "m" });
  await make("plain");
});

beforeEach(() => {
  cdpCalls.length = 0;
  cdpImpl = page;
  available = true;
  tabsOf = [tab(), tab({ tabId: "tab2", threadId: "t-bea", url: "https://other.example/" })];
  for (const fn of Object.values(nb)) fn.mockReset();
  nb.nativeBrowserAvailable.mockImplementation(async () => ({ available }));
  nb.nativeTabs.mockImplementation(async (threadId: string) => tabsOf.filter((x) => x.threadId === threadId));
  nb.nativeAgentTabs.mockImplementation(async (threadId: string) => ({ tabs: tabsOf.filter((x) => x.threadId === threadId), personsHidden: 0 }));
  Object.assign(where, { owners: [], hits: {}, frameOf: {} });
  Object.assign(doc, { origin: "https://example.com", mark: "m1", judged: "https://example.com", allowedFrames: ["https://pay.example"], frameOrigin: "https://pay.example", frameMark: "f1" });
  nb.nativeTicket.mockImplementation(async () => (doc.judged ? { ticket: "k1", origin: doc.judged } : null));
  nb.nativeFrameAllowed.mockImplementation(async (_tab: string, origin: string) => doc.allowedFrames.includes(origin));
  nb.nativeCdp.mockImplementation(async (tabId: string, method: string, params: object = {}, session?: string, ticket?: string) => {
    const c = { tabId, method, params: params as Record<string, unknown>, session, ticket };
    const mark = markRead(c);
    if (mark) return mark;
    const frames = frameRead(c);
    if (frames) return frames;
    cdpCalls.push(c);
    return cdpImpl(c);
  });
  nb.nativeCdpSubscribe.mockResolvedValue(undefined);
  nb.nativePlace.mockResolvedValue(undefined);
  nb.nativeDialog.mockResolvedValue(undefined);
  nb.nativeOpen.mockImplementation(async (threadId: string, _folder: string, url?: string) => tab({ threadId, tabId: "tab9", url: url ?? "", mode: "hidden" }));
  resetBrowserTools();
  Object.assign(pace, { settle: 0, afterNavigate: 1, loadWait: 50, poll: 5, frames: 1, input: 60, call: 200, evaluate: 300 });
});

afterEach(() => vi.restoreAllMocks());

// ---- The outline -----------------------------------------------------------------------------------------------

describe("renderSnapshot", () => {
  it("is an outline with refs on the elements that have a DOM node, text said once, and a map to reach them", () => {
    const out = renderSnapshot(TOP, []);
    expect(out.text).toBe(['e1 heading "Welcome" level=1', 'e2 button "Go"', "e3 iframe"].join("\n"));
    expect(out.refs.get("e2")).toEqual({ session: undefined, backendNodeId: 30, label: 'button "Go"' });
    expect([...out.refs.keys()]).toEqual(["e1", "e2", "e3"]);
  });

  it("keeps ignored and grouping nodes out but their children in, states and urls shown", () => {
    const nodes: AxNode[] = [
      { nodeId: "1", role: { value: "RootWebArea" }, childIds: ["2"] },
      { nodeId: "2", role: { value: "generic" }, childIds: ["3", "4"], parentId: "1" },
      { nodeId: "3", role: { value: "textbox" }, name: { value: "Email" }, value: { value: "a@b.c" }, properties: [{ name: "required", value: { value: true } }, { name: "focused", value: { value: true } }], backendDOMNodeId: 7, parentId: "2" },
      { nodeId: "4", role: { value: "checkbox" }, name: { value: "Remember" }, ignored: true, childIds: ["5"], parentId: "2" },
      { nodeId: "5", role: { value: "checkbox" }, name: { value: "Remember me" }, properties: [{ name: "checked", value: { value: "mixed" } }], backendDOMNodeId: 8, parentId: "4" },
    ];
    expect(renderSnapshot(nodes, []).text).toBe(['e1 textbox "Email" value="a@b.c" required focused', 'e2 checkbox "Remember me" checked=mixed'].join("\n"));
  });

  it("hangs an iframe's tree under its <iframe> element, its refs carrying the frame's session", () => {
    const out = renderSnapshot(TOP, [{ session: "fr1", parent: undefined, owner: 50, url: "https://pay.example/", nodes: FRAME }]);
    expect(out.text.split("\n")).toEqual(['e1 heading "Welcome" level=1', 'e2 button "Go"', "e3 iframe", '  frame "Inner"', '    e4 link "Pay" url=https://pay.example/x']);
    expect(out.refs.get("e4")).toEqual({ session: "fr1", backendNodeId: 120, label: 'link "Pay"' });
  });

  it("puts a frame whose owner it could not find after the page, and counts what a long page cuts", () => {
    const orphan = renderSnapshot(TOP, [{ session: "fr1", url: "https://pay.example/", nodes: FRAME }]);
    expect(orphan.text.split("\n").slice(-2)).toEqual(['frame "Inner"', '  e4 link "Pay" url=https://pay.example/x']);
    const cut = renderSnapshot(TOP, [], { lines: 2, chars: 10_000 });
    expect(cut.cut).toBeGreaterThan(0);
    expect(cut.text.split("\n").at(-1)).toMatch(/more elements not shown/);
    expect(cut.refs.size).toBe(2);
  });
});

describe("parseKey", () => {
  it("knows names, aliases, letters, chords and function keys", () => {
    expect(parseKey("Enter")).toMatchObject({ key: "Enter", vk: 13, text: "\r", modifiers: 0 });
    expect(parseKey("esc")).toMatchObject({ key: "Escape", vk: 27 });
    expect(parseKey("a")).toMatchObject({ key: "a", code: "KeyA", vk: 65, text: "a" });
    expect(parseKey("Control+a")).toMatchObject({ key: "a", modifiers: 2, text: undefined, commands: ["selectAll"] });
    expect(parseKey("Shift+Tab")).toMatchObject({ key: "Tab", modifiers: 8 });
    expect(parseKey("F5")).toMatchObject({ key: "F5", vk: 116 });
    expect(parseKey("Control++")).toMatchObject({ key: "+", modifiers: 2 });
    expect(parseKey("Banana+a")).toBeUndefined();
    expect(parseKey("Nope")).toBeUndefined();
  });
});

// ---- The tools -------------------------------------------------------------------------------------------------

describe("browser_snapshot", () => {
  it("reads the tree, watches frames once (setAutoAttach flatten), and keeps iframe sessions from attach events", async () => {
    const first = await call("ada", "browser_snapshot", { tabId: "tab1" });
    expect(first.refused).toBe(false);
    expect(first.text).toBe(['Page: https://example.com/ "Example"', 'e1 heading "Welcome" level=1', 'e2 button "Go"', "e3 iframe"].join("\n"));
    expect(calls("Target.setAutoAttach")).toEqual([{ tabId: "tab1", method: "Target.setAutoAttach", params: { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, session: undefined }]);
    expect(nb.nativeCdpSubscribe).toHaveBeenCalledWith("tab1", ["Target.attachedToTarget", "Target.detachedFromTarget", "Page.fileChooserOpened"]);
    expect(calls("Page.setInterceptFileChooserDialog")[0].params).toEqual({ enabled: true });

    attachFrame();
    const second = await snapshotText();
    expect(second).toContain('    e4 link "Pay" url=https://pay.example/x');
    // Once per tab: not again; the frame's own children are watched under its session.
    expect(calls("Target.setAutoAttach").filter((c) => !c.session)).toHaveLength(1);
    expect(calls("Target.setAutoAttach").filter((c) => c.session === "fr1")).toHaveLength(1);
    expect(calls("Accessibility.getFullAXTree").map((c) => c.session)).toEqual([undefined, undefined, "fr1"]);
  });

  it("forgets a frame that detached", async () => {
    await snapshotText();
    attachFrame();
    expect(await snapshotText()).toContain("Pay");
    sends({ tabId: "tab1", method: "Target.detachedFromTarget", params: { sessionId: "fr1" } });
    expect(await snapshotText()).not.toContain("Pay");
  });

  it("parks a hidden tab so it renders", async () => {
    tabsOf = [tab({ mode: "hidden" })];
    await snapshotText();
    expect(nb.nativePlace).toHaveBeenCalledWith("tab1", "parked");
  });
});

describe("browser_act", () => {
  it("clicks the middle of a ref's box on the top page: moved, pressed, released", async () => {
    await snapshotText();
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(done.refused).toBe(false);
    expect(done.text).toBe('Clicked e2 button "Go" at 120,210.');
    expect(calls("Input.dispatchMouseEvent").map((c) => [c.params.type, c.params.x, c.params.y, c.session])).toEqual([
      ["mouseMoved", 120, 210, undefined],
      ["mousePressed", 120, 210, undefined],
      ["mouseReleased", 120, 210, undefined],
    ]);
    expect(calls("Input.dispatchMouseEvent")[1].params).toMatchObject({ button: "left", clickCount: 1 });
    expect(calls("DOM.getBoxModel")[0].params).toEqual({ backendNodeId: 30 });
  });

  /** The order of the host's lock and the page's calls, in one list. */
  const lockedThenActed = () => {
    const order: string[] = [];
    nb.nativeLock.mockImplementation(async () => void order.push("lock"));
    const inner = nb.nativeCdp.getMockImplementation()!;
    nb.nativeCdp.mockImplementation(async (...args: Parameters<typeof inner>) => {
      order.push(String(args[1]));
      return inner(...args);
    });
    return order;
  };

  it("has the host lock a person's tab before an agent's first act there, and the shown document too, once", async () => {
    tabsOf = [tab({ openedByAgent: false })];
    await snapshotText();
    cdpCalls.length = 0;
    const order = lockedThenActed();
    expect((await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" })).refused).toBe(false);
    expect(nb.nativeLock).toHaveBeenCalledWith("tab1");
    const first = order.indexOf("Input.dispatchMouseEvent");
    expect(order.indexOf("lock")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("lock")).toBeLessThan(first);
    const script = calls("Runtime.evaluate").find((c) => String(c.params.expression).includes("credentials"));
    expect(script?.session).toBeUndefined();
    expect(order.indexOf("Runtime.evaluate")).toBeLessThan(first);
    // The page's own CDP never sets up WebAuthn: the host does, and keeps its authenticator's id.
    expect(calls("WebAuthn.enable")).toHaveLength(0);
    cdpCalls.length = 0;
    tabsOf = [tab({ openedByAgent: false, locked: true })];
    await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(nb.nativeLock).toHaveBeenCalledTimes(2);
    expect(calls("Runtime.evaluate").filter((c) => String(c.params.expression).includes("credentials"))).toHaveLength(0);
    // The host took the lock out again (a frame did not answer): the next lock is a new one, for the documents of then.
    tabsOf = [tab({ openedByAgent: false })];
    await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(calls("Runtime.evaluate").filter((c) => String(c.params.expression).includes("credentials")).length).toBeGreaterThan(0);
  });

  it("does not act in a person's tab when the host could not lock it", async () => {
    tabsOf = [tab({ openedByAgent: false })];
    await snapshotText();
    nb.nativeLock.mockRejectedValue({ kind: "io", message: "dummyPlane did not do this: it could not keep passkeys, Windows Hello, print and payment away from this tab first. (no target)" });
    cdpCalls.length = 0;
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(done.refused).toBe(true);
    expect(done.text).toContain("passkeys");
    expect(calls("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("has the host check an agent's own tab's lock before each act, and acts not when it is gone", async () => {
    await snapshotText();
    cdpCalls.length = 0;
    await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(nb.nativeLock).toHaveBeenCalledWith("tab1");
    expect(calls("WebAuthn.enable")).toHaveLength(0);
    nb.nativeLock.mockRejectedValue({ kind: "io", message: "dummyPlane closed this tab: its passkey lock no longer answered. Open a new tab with browser_open." });
    cdpCalls.length = 0;
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(done.refused).toBe(true);
    expect(done.text).toContain("closed this tab");
    expect(calls("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("runs no agent's script in a tab whose lock the host cannot keep", async () => {
    nb.nativeLock.mockRejectedValue(new Error("no tab tab1"));
    cdpCalls.length = 0;
    const done = await call("ada", "browser_evaluate", { tabId: "tab1", expression: "1" });
    expect(done.refused).toBe(true);
    expect(done.text).toContain("passkeys");
    expect(calls("Runtime.evaluate").filter((c) => c.params.expression !== "({o:location.origin,d:window.__dpDoc})")).toHaveLength(0);
  });

  it("adds the <iframe> element's content box to a click in a frame, and dispatches it at the top level", async () => {
    await snapshotText();
    attachFrame();
    await snapshotText();
    cdpCalls.length = 0;
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e4", action: "click" });
    // Link's middle in the frame 25,25 + the iframe's content origin 300,400.
    expect(done.text).toBe('Clicked e4 link "Pay" at 325,425.');
    const box = calls("DOM.getBoxModel");
    expect(box.map((c) => [c.params.backendNodeId, c.session])).toEqual([[120, "fr1"], [50, undefined]]);
    expect(calls("DOM.getFrameOwner")[0]).toMatchObject({ params: { frameId: "FRAME1" }, session: undefined });
    for (const c of calls("Input.dispatchMouseEvent")) expect(c.session).toBeUndefined();
    expect(calls("Input.dispatchMouseEvent").at(-1)?.params).toMatchObject({ type: "mouseReleased", x: 325, y: 425 });
  });

  it("clicks, hovers and scrolls at a point without a ref; scrolls the page's middle by default", async () => {
    await call("ada", "browser_act", { tabId: "tab1", x: 5, y: 6, action: "click" });
    expect(calls("Input.dispatchMouseEvent").map((c) => [c.params.type, c.params.x, c.params.y])).toEqual([["mouseMoved", 5, 6], ["mousePressed", 5, 6], ["mouseReleased", 5, 6]]);
    cdpCalls.length = 0;
    await call("ada", "browser_act", { tabId: "tab1", x: 9, y: 9, action: "hover" });
    expect(calls("Input.dispatchMouseEvent").map((c) => c.params.type)).toEqual(["mouseMoved"]);
    cdpCalls.length = 0;
    cdpImpl = (c) => (c.method === "Page.getLayoutMetrics" ? { cssVisualViewport: { clientWidth: 800, clientHeight: 600 } } : {});
    await call("ada", "browser_act", { tabId: "tab1", action: "scroll", deltaY: -250 });
    expect(calls("Input.dispatchMouseEvent")[0].params).toEqual({ type: "mouseWheel", x: 400, y: 300, deltaX: 0, deltaY: -250 });
  });

  it("types into a ref's focused element (Input.insertText, in its session) and presses keys", async () => {
    await snapshotText();
    attachFrame();
    await snapshotText();
    cdpCalls.length = 0;
    const typed = await call("ada", "browser_act", { tabId: "tab1", ref: "e4", action: "type", text: "héllo" });
    expect(typed.text).toBe('Typed 5 characters into e4 link "Pay".');
    expect(calls("DOM.focus")[0]).toMatchObject({ params: { backendNodeId: 120 }, session: "fr1" });
    expect(calls("Input.insertText")[0]).toMatchObject({ params: { text: "héllo" }, session: "fr1" });
    cdpCalls.length = 0;
    await call("ada", "browser_act", { tabId: "tab1", action: "press", key: "Enter" });
    expect(calls("Input.dispatchKeyEvent").map((c) => [c.params.type, c.params.key])).toEqual([["keyDown", "Enter"], ["keyUp", "Enter"]]);
  });

  it("chooses a select's option inside the page", async () => {
    await snapshotText();
    cdpImpl = (c) => {
      if (c.method === "DOM.resolveNode") return { object: { objectId: "obj1" } };
      if (c.method === "Runtime.callFunctionOn") return { result: { value: { ok: true, chosen: "Blue" } } };
      return page(c);
    };
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "select", text: "blue" });
    expect(done.text).toBe('Chose "Blue" in e2 button "Go".');
    expect(calls("Runtime.callFunctionOn")[0].params).toMatchObject({ objectId: "obj1", arguments: [{ value: "blue" }] });
  });

  it("refuses an unknown ref, a gone element, and bad arguments, without touching the page", async () => {
    await snapshotText();
    expect((await call("ada", "browser_act", { tabId: "tab1", ref: "e99", action: "click" })).text).toMatch(/Unknown ref e99/);
    cdpImpl = (c) => {
      if (c.method === "DOM.getBoxModel") throw { message: "Could not find node with given id" };
      return page(c);
    };
    const gone = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(gone.refused).toBe(true);
    expect(gone.text).toMatch(/e2 is no longer on the page/);
    expect((await call("ada", "browser_act", { tabId: "tab1", action: "dance" })).text).toMatch(/Unknown action/);
    expect((await call("ada", "browser_act", { tabId: "tab1", action: "click", x: 4 })).text).toMatch(/ref .* or x and y/);
    expect((await call("ada", "browser_act", { tabId: "tab1", action: "press", key: "Banana+Q" })).text).toMatch(/Unknown key/);
    expect(calls("Input.dispatchMouseEvent")).toHaveLength(0);
  });
});

describe("a page dialog", () => {
  const dialogEvent = (): NativeBrowserEvent => ({ kind: "dialog", tabId: "tab1", threadId: "t-ada", dialog: { dialogId: "d1", kind: "confirm", message: "Sure?", defaultText: "" } });

  it("does not hold a click whose release never comes back: it ends with 'a dialog may be open' after the input time-out", async () => {
    await snapshotText();
    cdpImpl = (c) => (c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseReleased" ? new Promise(() => undefined) : page(c));
    const started = Date.now();
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(done.refused).toBe(true);
    expect(done.text).toMatch(/a dialog may be open/);
    expect(done.text).toContain("browser_dialog");
  });

  it("answers at once, naming the dialog, when its event arrives while the click waits; browser_dialog then answers it", async () => {
    await snapshotText();
    browserHandler?.(dialogEvent()); // a dialog opened by an earlier call is known too
    browserHandler?.({ kind: "dialogClosed", tabId: "tab1", threadId: "t-ada", dialogId: "d1" });
    cdpImpl = (c) => (c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseReleased" ? new Promise(() => undefined) : page(c));
    pace.input = 5_000;
    const pending = call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    await vi.waitFor(() => expect(calls("Input.dispatchMouseEvent")).toHaveLength(3));
    browserHandler?.(dialogEvent());
    const done = await pending;
    expect(done.refused).toBe(false);
    expect(done.text).toBe('A page dialog opened (confirm: "Sure?"). The page waits until you answer it with browser_dialog.');

    // Meanwhile the page is held: other calls say so instead of piling up behind the dialog.
    const held = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(held.refused).toBe(true);
    expect(held.text).toMatch(/A page dialog is open \(confirm: "Sure\?"\)/);

    const answered = await call("ada", "browser_dialog", { tabId: "tab1", accept: true });
    expect(answered.text).toBe("Answered the confirm dialog: accepted.");
    expect(nb.nativeDialog).toHaveBeenCalledWith("tab1", "d1", true, undefined);
    expect((await call("ada", "browser_dialog", { tabId: "tab1", accept: true })).text).toMatch(/No dialog is open/);
  });

  it("passes a prompt's text", async () => {
    await call("ada", "browser_tabs");
    browserHandler?.({ kind: "dialog", tabId: "tab1", threadId: "t-ada", dialog: { dialogId: "d2", kind: "prompt", message: "Name?", defaultText: "" } });
    await call("ada", "browser_dialog", { tabId: "tab1", accept: true, text: "Ada" });
    expect(nb.nativeDialog).toHaveBeenCalledWith("tab1", "d2", true, "Ada");
  });
});

describe("an act is tied to the page its guard judged", () => {
  it("does nothing on a page that moved to another site, or that no guard judged", async () => {
    await snapshotText();
    cdpCalls.length = 0;
    doc.origin = "https://mail.example";
    for (const [tool, args] of [
      ["browser_evaluate", { tabId: "tab1", expression: "document.cookie" }],
      ["browser_act", { tabId: "tab1", ref: "e2", action: "click" }],
      ["browser_snapshot", { tabId: "tab1" }],
      ["browser_screenshot", { tabId: "tab1" }],
      ["browser_wait_for", { tabId: "tab1", text: "x", timeoutMs: 10 }],
    ] as const) {
      const done = await call("ada", tool, args);
      expect(done.refused, tool).toBe(true);
      expect(done.text, tool).toMatch(/not the one its guard judged/);
    }
    doc.origin = "https://example.com";
    doc.judged = null;
    expect((await call("ada", "browser_evaluate", { tabId: "tab1", expression: "1" })).text).toMatch(/never judged/);
    expect(calls("Runtime.evaluate")).toHaveLength(0);
    expect(calls("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("stops an act whose document changed after the tool began, before it acts", async () => {
    await snapshotText();
    cdpCalls.length = 0;
    // The document is replaced once the box was read, just before the click.
    cdpImpl = (c) => {
      if (c.method === "DOM.getBoxModel") doc.mark = "m2";
      return page(c);
    };
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(done.refused).toBe(true);
    expect(calls("Input.dispatchMouseEvent")).toHaveLength(0);
  });

  it("runs an agent's script only in the judged document: the check is part of the script", () => {
    const script = tiedScript("m1", "document.title");
    expect(script).toContain('window.__dpDoc!=="m1"');
    expect(script).toContain('(0,eval)("document.title")');
  });

  it("writes an agent's text as a string that ends nothing round it, and that reads the same", () => {
    const text = 'a "quote", a \\ and </script><!-- \u2028\u2029 ${x}';
    const script = tiedScript("m1", JSON.stringify(text));
    expect(script).not.toContain("</script");
    expect(script).not.toContain("<!--");
    expect(script).not.toMatch(/[\u2028\u2029]/);
    expect(new Function("window", `return ${script}`)({ __dpDoc: "m1" })).toBe(text);
  });

  it("spends the ticket of its very call when the client names it", async () => {
    await answer({ callId: 1, nodeId: "ada", method: "tools/call", params: { name: "browser_evaluate", arguments: { tabId: "tab1", expression: "1" }, _meta: { "claudecode/toolUseId": "toolu_42" } } });
    expect(nb.nativeTicket).toHaveBeenCalledWith("tab1", "browser_evaluate", "toolu_42");
    expect(calls("Runtime.evaluate").every((c) => c.ticket === "k1")).toBe(true);
  });

  it("reads a tab id exactly as written: a spaced one is no tab", async () => {
    const done = await call("ada", "browser_snapshot", { tabId: " tab1 " });
    expect(done.refused).toBe(true);
    expect(calls("Accessibility.getFullAXTree")).toHaveLength(0);
  });
});

describe("a frame of another site", () => {
  it("is left out of a snapshot, and said so, unless the person allowed its site", async () => {
    doc.allowedFrames = [];
    await call("ada", "browser_snapshot", { tabId: "tab1" });
    attachFrame();
    const text = (await call("ada", "browser_snapshot", { tabId: "tab1" })).text;
    expect(text).not.toContain("Pay");
    expect(text).toContain("1 frame of other sites left out");
    expect(calls("Accessibility.getFullAXTree").filter((c) => c.session === "fr1")).toHaveLength(0);
  });

  it("is acted on only while its document is the one the snapshot read", async () => {
    await call("ada", "browser_snapshot", { tabId: "tab1" });
    attachFrame();
    expect((await call("ada", "browser_snapshot", { tabId: "tab1" })).text).toContain("Pay");
    cdpCalls.length = 0;
    doc.frameMark = "f2";
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e4", action: "type", text: "hello" });
    expect(done.refused).toBe(true);
    expect(calls("Input.insertText")).toHaveLength(0);
  });
});

describe("a frame of a site not allowed, reached without a ref (F-1)", () => {
  const payFrame = async () => {
    await call("ada", "browser_snapshot", { tabId: "tab1" });
    attachFrame();
    where.owners = [{ backendNodeId: 50, frameId: "FRAME1" }];
    where.frameOf = { 50: "FRAME1" };
    cdpImpl = (c) => (c.method === "Page.captureScreenshot" ? { data: "iVBORw0KGgo=" } : page(c));
    cdpCalls.length = 0;
  };

  it("takes no screenshot while the page draws one, and takes it once the site is allowed", async () => {
    doc.allowedFrames = [];
    await payFrame();
    const shot = await call("ada", "browser_screenshot", { tabId: "tab1" });
    expect(shot.refused).toBe(true);
    expect(shot.text).toContain("https://pay.example");
    expect(calls("Page.captureScreenshot")).toHaveLength(0);
    doc.allowedFrames = ["https://pay.example"];
    expect((await call("ada", "browser_screenshot", { tabId: "tab1" })).refused).toBe(false);
  });

  it("takes the screenshot when such a frame is not drawn", async () => {
    doc.allowedFrames = [];
    await payFrame();
    // Not rendered: it has no box.
    where.owners = [{ backendNodeId: 51, frameId: "FRAME1" }];
    expect((await call("ada", "browser_screenshot", { tabId: "tab1" })).refused).toBe(false);
  });

  it("refuses a frame dummyPlane cannot place, drawn on the page", async () => {
    cdpImpl = (c) => (c.method === "Page.captureScreenshot" ? { data: "iVBORw0KGgo=" } : page(c));
    where.owners = [{ backendNodeId: 50, frameId: "UNKNOWN" }];
    const shot = await call("ada", "browser_screenshot", { tabId: "tab1" });
    expect(shot.refused).toBe(true);
    expect(calls("Page.captureScreenshot")).toHaveLength(0);
  });

  it("does not click at x,y landing in it, and does once its site is allowed, through the frame", async () => {
    doc.allowedFrames = [];
    await payFrame();
    where.hits = { top: { backendNodeId: 50, frameId: "TOP" }, fr1: { backendNodeId: 120, frameId: "FRAME1" } };
    const done = await call("ada", "browser_act", { tabId: "tab1", action: "click", x: 400, y: 500 });
    expect(done.refused).toBe(true);
    expect(calls("Input.dispatchMouseEvent")).toHaveLength(0);
    doc.allowedFrames = ["https://pay.example"];
    expect((await call("ada", "browser_act", { tabId: "tab1", action: "click", x: 400, y: 500 })).refused).toBe(false);
    expect(calls("Input.dispatchMouseEvent").length).toBeGreaterThan(0);
  });

  it("clicks at x,y on the top page itself", async () => {
    doc.allowedFrames = [];
    await payFrame();
    where.hits = { top: { backendNodeId: 30, frameId: "TOP" } };
    expect((await call("ada", "browser_act", { tabId: "tab1", action: "click", x: 120, y: 210 })).refused).toBe(false);
  });

  it("types nothing with no ref while one is on the page: the focus may be in it", async () => {
    doc.allowedFrames = [];
    await payFrame();
    const done = await call("ada", "browser_act", { tabId: "tab1", action: "type", text: "secret" });
    expect(done.refused).toBe(true);
    expect(done.text).toContain("https://pay.example");
    expect(calls("Input.insertText")).toHaveLength(0);
  });
});

describe("a call with no id of its own (T-1)", () => {
  it("is refused before any ticket is asked for or the page is touched", async () => {
    const result = (await answer({ callId: 1, nodeId: "ada", method: "tools/call", params: { name: "browser_evaluate", arguments: { tabId: "tab1", expression: "1" } } })) as { content: { text?: string }[]; isError?: boolean };
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("no id");
    expect(nb.nativeTicket).not.toHaveBeenCalled();
    expect(calls("Runtime.evaluate")).toHaveLength(0);
  });
});

describe("uploads and downloads", () => {
  it("says plainly that a click opened a file chooser, once, and uploads nothing", async () => {
    await snapshotText();
    cdpImpl = (c) => {
      if (c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseReleased") sends({ tabId: "tab1", method: "Page.fileChooserOpened", params: { mode: "selectSingle" } });
      return page(c);
    };
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(done.text).toContain("Agents cannot upload files yet");
    expect(calls("DOM.setFileInputFiles")).toHaveLength(0);
    const again = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "press", key: "Enter" });
    expect(again.text).not.toContain("upload");
  });

  it("says plainly that a click started a download the person is asked about", async () => {
    await snapshotText();
    cdpImpl = (c) => {
      if (c.method === "Input.dispatchMouseEvent" && c.params.type === "mouseReleased")
        browserHandler?.({ kind: "download", tabId: "tab1", threadId: "t-ada", download: { downloadId: "dl1", url: "https://example.com/a.zip", state: "asked" } });
      return page(c);
    };
    const done = await call("ada", "browser_act", { tabId: "tab1", ref: "e2", action: "click" });
    expect(done.text).toContain("agents cannot download files yet");
  });
});

describe("the chat's own tabs", () => {
  it("refuses another chat's tab on every tool that takes one, and touches nothing", async () => {
    const args: Record<string, Record<string, unknown>> = {
      browser_navigate: { url: "https://x.example" },
      browser_snapshot: {},
      browser_act: { action: "click", x: 1, y: 1 },
      browser_evaluate: { expression: "1" },
      browser_wait_for: { text: "a" },
      browser_screenshot: {},
      browser_dialog: { accept: true },
      browser_close: {},
      browser_resize: { width: 500, height: 500 },
    };
    for (const [name, rest] of Object.entries(args)) {
      const result = await call("ada", name, { tabId: "tab2", ...rest });
      expect(result.refused, name).toBe(true);
      expect(result.text, name).toBe("No tab tab2 in this chat. browser_tabs lists yours.");
    }
    expect(cdpCalls).toHaveLength(0);
    expect(nb.nativeClose).not.toHaveBeenCalled();
    expect(nb.nativeNavigate).not.toHaveBeenCalled();
    expect((await call("ada", "browser_snapshot", {})).text).toMatch(/Give tabId/);
  });

  it("lists only the chat's tabs", async () => {
    const text = (await call("ada", "browser_tabs")).text;
    expect(text).toContain("tab1");
    expect(text).not.toContain("tab2");
    tabsOf = [];
    expect((await call("ada", "browser_tabs")).text).toMatch(/No tab is open/);
  });

  it("under Full auto only counts the person's tabs, with no address or title (B-1)", async () => {
    nb.nativeAgentTabs.mockImplementation(async () => ({ tabs: [tab({ tabId: "mine", agentsProfile: true, url: "https://x.test/", title: "x" })], personsHidden: 2 }));
    const text = (await call("ada", "browser_tabs")).text;
    expect(text).toContain("mine");
    expect(text).toContain("2 tabs of the person's own browser");
    expect(text).not.toContain("tab1");
    expect(text).not.toContain("example.com");
  });

  it("refuses an agent that is not a chat of the engine", async () => {
    expect((await call("plain", "browser_tabs")).text).toMatch(/belongs to a chat/);
  });
});

describe("the other tools", () => {
  it("opens a tab of the chat in its project's folder, as an agent's, and parks it", async () => {
    const done = await call("ada", "browser_open", { url: "example.com/docs" });
    expect(nb.nativeOpen).toHaveBeenCalledWith("t-ada", "C:/proj", "https://example.com/docs", true, "toolu_t");
    expect(nb.nativePlace).toHaveBeenCalledWith("tab9", "parked");
    expect(done.refused).toBe(false);
    expect(done.text).toContain("Tab tab9 opened");
    expect((await call("ada", "browser_open", { url: "javascript:alert(1)" })).refused).toBe(true);
    await call("ada", "browser_open", {});
    expect(nb.nativeOpen).toHaveBeenLastCalledWith("t-ada", "C:/proj", undefined, true, "toolu_t");
    expect((await call("ada", "browser_open", { url: "localhost:5173/x" })).text).toContain("tab9");
    expect(nb.nativeOpen).toHaveBeenLastCalledWith("t-ada", "C:/proj", "http://localhost:5173/x", true, "toolu_t");
  });

  it("navigates to an address or in the history, and wants one of the two", async () => {
    const to = await call("ada", "browser_navigate", { tabId: "tab1", url: "https://example.org/a" });
    expect(nb.nativeNavigate).toHaveBeenCalledWith("tab1", "https://example.org/a", true, "toolu_t");
    expect(to.text).toMatch(/^At https:\/\/example.com\//);
    await call("ada", "browser_navigate", { tabId: "tab1", action: "back" });
    expect(nb.nativeHistory).toHaveBeenCalledWith("tab1", "back", true, "toolu_t");
    expect((await call("ada", "browser_navigate", { tabId: "tab1" })).text).toMatch(/Give url, or action/);
    expect((await call("ada", "browser_navigate", { tabId: "tab1", action: "sideways" })).text).toMatch(/Unknown action/);
  });

  it("locks the tab before it moves it, a person's tab included, and moves nothing when it cannot", async () => {
    tabsOf = [tab({ openedByAgent: false })];
    const order: string[] = [];
    nb.nativeLock.mockImplementation(async () => void order.push("lock"));
    nb.nativeNavigate.mockImplementation(async () => void order.push("navigate"));
    nb.nativeHistory.mockImplementation(async () => void order.push("history"));
    await call("ada", "browser_navigate", { tabId: "tab1", url: "https://example.org/a" });
    await call("ada", "browser_navigate", { tabId: "tab1", action: "reload" });
    expect(order).toEqual(["lock", "navigate", "lock", "history"]);
    nb.nativeLock.mockRejectedValue({ kind: "io", message: "dummyPlane did not do this: it could not keep passkeys, Windows Hello, print and payment away from this tab first." });
    const done = await call("ada", "browser_navigate", { tabId: "tab1", url: "https://example.org/b" });
    expect(done.refused).toBe(true);
    expect(done.text).toContain("passkeys");
    expect(nb.nativeNavigate).toHaveBeenCalledTimes(1);
  });

  it("tells the agent plainly that a site asked for a sign-in and was refused, once", async () => {
    await call("ada", "browser_tabs"); // the tool listens to the browser's events from its first call
    browserHandler?.({ kind: "authRefused", tabId: "tab1", threadId: "t-ada", origin: "http://intranet.example", scheme: "NTLM" });
    const to = await call("ada", "browser_navigate", { tabId: "tab1", url: "http://intranet.example/" });
    expect(to.text).toContain("http://intranet.example asked for a sign-in (NTLM) and was refused");
    const again = await call("ada", "browser_navigate", { tabId: "tab1", url: "https://example.org/" });
    expect(again.text).not.toContain("sign-in");
  });

  it("evaluates by value, awaiting promises, and tells a script's error", async () => {
    cdpImpl = () => ({ result: { type: "string", value: "Example" } });
    expect((await call("ada", "browser_evaluate", { tabId: "tab1", expression: "document.title" })).text).toBe("Example");
    expect(calls("Runtime.evaluate")[0].params).toEqual({ expression: tiedScript("m1", "document.title"), returnByValue: true, awaitPromise: true });
    cdpImpl = () => ({ result: { type: "object" }, exceptionDetails: { exception: { description: "ReferenceError: x is not defined" } } });
    const bad = await call("ada", "browser_evaluate", { tabId: "tab1", expression: "x" });
    expect(bad.refused).toBe(true);
    expect(bad.text).toBe("The script threw: ReferenceError: x is not defined");
  });

  it("waits for text or a selector until it is there, or the time is up", async () => {
    let seen = 0;
    cdpImpl = () => ({ result: { value: ++seen >= 3 } });
    const found = await call("ada", "browser_wait_for", { tabId: "tab1", text: "Done", selector: "#ok", timeoutMs: 2_000 });
    expect(found.refused).toBe(false);
    expect(found.text).toMatch(/^Found text "Done" and selector #ok after \d+ ms\.$/);
    expect(calls("Runtime.evaluate")[0].params.expression).toContain('(document.body && document.body.innerText.includes("Done")) && !!document.querySelector("#ok")');
    expect(calls("Runtime.evaluate")[0].params.expression).toContain('window.__dpDoc==="m1"');
    cdpImpl = () => ({ result: { value: false } });
    const late = await call("ada", "browser_wait_for", { tabId: "tab1", text: "Never", timeoutMs: 40 });
    expect(late.refused).toBe(true);
    expect(late.text).toMatch(/^Not found after \d+ ms: text "Never"\.$/);
  });

  it("answers a screenshot as a PNG image item, parking a hidden tab for it and back", async () => {
    tabsOf = [tab({ mode: "hidden" })];
    cdpImpl = () => ({ data: "iVBORw0KGgo=" });
    const shot = await call("ada", "browser_screenshot", { tabId: "tab1" });
    expect(shot.content[1]).toEqual({ type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" });
    expect(calls("Page.captureScreenshot")[0].params).toEqual({ format: "png" });
    expect(nb.nativePlace.mock.calls).toEqual([["tab1", "parked"], ["tab1", "hidden"]]);
  });

  it("resizes with the device-metrics override, closes, and forgets a closed tab", async () => {
    await call("ada", "browser_resize", { tabId: "tab1", width: 390, height: 844 });
    expect(calls("Emulation.setDeviceMetricsOverride")[0].params).toEqual({ width: 390, height: 844, deviceScaleFactor: 0, mobile: false });
    expect((await call("ada", "browser_close", { tabId: "tab1" })).text).toBe("Tab tab1 closed.");
    expect(nb.nativeClose).toHaveBeenCalledWith("tab1");
  });

  it("turns a failure of the page into an answer", async () => {
    cdpImpl = () => {
      throw { message: "Target closed" };
    };
    const result = await call("ada", "browser_evaluate", { tabId: "tab1", expression: "1" });
    expect(result.refused).toBe(true);
    expect(result.text).toBe("The browser failed: Target closed");
  });
});

describe("the router", () => {
  const listed = async (nodeId: string) => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { required?: string[]; properties: Record<string, unknown> } }[] }).tools;

  it("lists the eleven tools to a chat of the engine while the built-in browser is there", async () => {
    const tools = await listed("ada");
    const browser = tools.filter((x) => x.name.startsWith("browser_"));
    expect(browser.map((x) => x.name)).toEqual([
      "browser_open",
      "browser_tabs",
      "browser_navigate",
      "browser_snapshot",
      "browser_act",
      "browser_evaluate",
      "browser_wait_for",
      "browser_screenshot",
      "browser_dialog",
      "browser_close",
      "browser_resize",
    ]);
    for (const spec of browser) expect(spec.description.length).toBeGreaterThan(10);
    expect(browser.find((x) => x.name === "browser_act")?.inputSchema.required).toEqual(["tabId", "action"]);
    expect(Object.keys(browser.find((x) => x.name === "browser_act")!.inputSchema.properties)).toEqual(["tabId", "action", "ref", "x", "y", "text", "key", "deltaY"]);
  });

  it("lists none when the browser is off or missing, or the agent is no chat", async () => {
    available = false;
    expect((await listed("ada")).some((x) => x.name.startsWith("browser_"))).toBe(false);
    available = true;
    nb.nativeBrowserAvailable.mockRejectedValueOnce(new Error("no such command"));
    expect((await listed("ada")).some((x) => x.name.startsWith("browser_"))).toBe(false);
    expect((await listed("plain")).some((x) => x.name.startsWith("browser_"))).toBe(false);
  });

  it("routes a call to the browser tool, and refuses a fleet's", async () => {
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "chef" } });
    expect((await call("ada", "browser_tabs")).text).toContain("tab1");
    expect((await call("chef", "browser_tabs")).refused).toBe(true);
  });
});
