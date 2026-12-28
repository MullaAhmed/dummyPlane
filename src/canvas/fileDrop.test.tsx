// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ChatBody } from "@/chat/ChatBody";
import type { ChatShown } from "@/chat/shown";
import { actionsOf, shownOf } from "@/chat/testShape";
import { DropVeil } from "@/components/DropVeil";
import { canvasStore } from "./canvasStore";
import { installFileDrop } from "./fileDrop";

const { toastError, load } = vi.hoisted(() => ({ toastError: vi.fn(), load: vi.fn() }));
vi.mock("@/lib/errorToast", async (original) => ({ ...(await original<typeof import("@/lib/errorToast")>()), toastError }));
vi.mock("@excalidraw/excalidraw", () => ({
  loadSceneOrLibraryFromBlob: load,
  restoreElements: (elements: unknown[]) => elements,
  newElementWith: (element: object) => element,
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shape = (id: string, x: number, extra: object = {}) => ({ id, type: "rectangle", x, y: 0, width: 300, height: 200, groupIds: [], frameId: null, isDeleted: false, ...extra });
const node = (id: string, x: number, kind = "terminal") => shape(id, x, { type: "embeddable", link: `dummyplane://${kind}/${id}`, customData: { kind } });
const VIEW = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 700, offsetLeft: 0, offsetTop: 0, activeTool: { type: "selection" }, selectedElementIds: {}, activeEmbeddable: null };

/** A canvas as Excalidraw's: a drop that reaches it loads the file over what is there. */
let scene: { id: string }[];
const reached = vi.fn((_file: File) => void (scene = []));
const api = {
  getSceneElements: () => scene,
  getSceneElementsIncludingDeleted: () => scene,
  getAppState: () => VIEW,
  updateScene: vi.fn(({ elements }: { elements: { id: string }[] }) => void (scene = elements)),
  addFiles: vi.fn(),
};

function Node({ id, children }: { id: string; children?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} data-node-id={id}>
      <header>{id}</header>
      {children}
      <DropVeil scope={box} />
    </div>
  );
}

let root: Root;
let host: HTMLDivElement;
let stop: () => void;
let actions: ReturnType<typeof actionsOf>;
const draw = (chat: Partial<ChatShown> = {}) =>
  act(async () =>
    root.render(
      <>
        <aside>rail</aside>
        <div className="excalidraw" onDrop={(event) => reached(event.dataTransfer.files[0])}>
          <canvas />
          <Node id="chat">
            <ChatBody shown={shownOf(chat)} actions={actions} />
          </Node>
          <Node id="board" />
        </div>
      </>,
    ),
  );

beforeEach(async () => {
  vi.stubGlobal("DataTransfer", class {
    files: File[] = [];
    types = ["Files"];
    items = { add: (file: File) => this.files.push(file) };
  });
  vi.stubGlobal("DragEvent", class extends Event {
    dataTransfer: unknown;
    constructor(type: string, init: EventInit & { dataTransfer: unknown }) {
      super(type, init);
      this.dataTransfer = init.dataTransfer;
    }
  });
  scene = [node("chat", 0), node("board", 400, "kanban")];
  canvasStore.setState({ api: api as unknown as ExcalidrawImperativeAPI });
  actions = actionsOf();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  stop = installFileDrop(window);
  await draw();
});
afterEach(async () => {
  stop();
  await act(async () => root.unmount());
  document.body.replaceChildren();
  canvasStore.setState({ api: null });
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const png = new File(["x"], "one.png", { type: "image/png" });
const drawing = new File(["{}"], "plan.excalidraw");
async function drag(type: "dragover" | "drop", on: string, at: { x: number; y: number }, files: File[] = [png], extra: object = {}) {
  const dataTransfer = { types: ["Files"], files, dropEffect: "copy", ...extra };
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX: at.x, clientY: at.y, dataTransfer });
  await act(async () => {
    host.querySelector(on)!.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  return { kept: event.defaultPrevented, effect: dataTransfer.dropEffect };
}
const veil = (id: string) => host.querySelector(`[data-node-id=${id}] [data-drop-veil]`);
const names = () => scene.map((e) => e.id);
const FIELD = "[data-chat-field]";
const IN_CHAT = { x: 100, y: 100 };
const ON_BOARD = { x: 500, y: 100 };
const BARE = { x: 900, y: 600 };

describe("a file dropped on a chat card", () => {
  it("is attached to its message, from the field and from its header, and never reaches the canvas", async () => {
    await drag("drop", FIELD, IN_CHAT, [drawing, png]);
    expect(actions.attach).toHaveBeenLastCalledWith([drawing, png]);
    await drag("drop", "[data-node-id=chat] header", IN_CHAT);
    expect(actions.attach).toHaveBeenLastCalledWith([png]);
    expect(reached).not.toHaveBeenCalled();
    expect(names()).toEqual(["chat", "board"]);
  });

  it("is attached when the card is not the active one, whose bare part is the canvas's", async () => {
    await drag("drop", "canvas", IN_CHAT);
    expect(actions.attach).toHaveBeenCalledWith([png]);
    expect(reached).not.toHaveBeenCalled();
  });

  it("goes where it was last dragged over when the drop comes with no place", async () => {
    await drag("dragover", "canvas", IN_CHAT);
    await drag("drop", "canvas", { x: 0, y: 0 });
    expect(actions.attach).toHaveBeenCalledWith([png]);
  });

  it("shows that it will be, while it is over the card alone", async () => {
    expect((await drag("dragover", "canvas", IN_CHAT)).effect).toBe("copy");
    expect(veil("chat")!.getAttribute("data-drop-veil")).toBe("takes");
    await drag("dragover", "canvas", BARE);
    expect(veil("chat")).toBeNull();
    await drag("dragover", FIELD, IN_CHAT);
    await drag("drop", FIELD, IN_CHAT);
    expect(veil("chat")).toBeNull();
  });

  it("does nothing while the engine is away, and says why", async () => {
    await draw({ link: { state: "reconnecting" } as unknown as ChatShown["link"], draft: "words" });
    expect((await drag("dragover", FIELD, IN_CHAT)).effect).toBe("none");
    expect(veil("chat")!.textContent).toContain("The engine cannot be reached");
    await drag("drop", FIELD, IN_CHAT, [drawing]);
    expect(actions.attach).not.toHaveBeenCalled();
    expect(reached).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("The engine cannot be reached"), {});
  });

  it("leaves out a folder, and says so", async () => {
    const item = (file: File, isDirectory: boolean) => ({ kind: "file", getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory }) });
    await drag("drop", FIELD, IN_CHAT, [], { items: [item(new File([], "src"), true), item(png, false)] });
    expect(actions.attach).toHaveBeenCalledWith([png]);
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it("leaves dropped words to the field", async () => {
    expect((await drag("drop", FIELD, IN_CHAT, [], { types: ["text/plain"] })).kept).toBe(false);
  });
});

describe("a file dropped on another node", () => {
  it.each(["[data-node-id=board] header", "canvas"])("goes nowhere, and the node says so (%s)", async (on) => {
    expect((await drag("dragover", on, ON_BOARD)).effect).toBe("none");
    expect(veil("board")!.getAttribute("data-drop-veil")).toBe("refuses");
    await drag("drop", on, ON_BOARD, [drawing]);
    expect(reached).not.toHaveBeenCalled();
    expect(names()).toEqual(["chat", "board"]);
    expect(toastError).toHaveBeenCalledOnce();
  });
});

describe("a file dropped on the bare canvas", () => {
  const holds = (...elements: object[]) => load.mockResolvedValueOnce({ type: "application/vnd.excalidraw+json", data: { elements, appState: {}, files: { f: { id: "f" } } } });

  it.each([drawing, png])("adds the drawings it holds, and removes nothing ($name)", async (file) => {
    holds(shape("s", 0), node("other", 0));
    await drag("drop", "canvas", BARE, [file]);
    expect(reached).not.toHaveBeenCalled();
    expect(names().slice(0, 2)).toEqual(["chat", "board"]);
    expect(scene).toHaveLength(3);
    expect(scene[2]).toMatchObject({ type: "rectangle", x: 750, y: 500 });
    expect(api.addFiles).toHaveBeenCalledWith([{ id: "f" }]);
  });

  it("says so when it holds none", async () => {
    holds(node("other", 0));
    await drag("drop", "canvas", BARE, [drawing]);
    expect(names()).toEqual(["chat", "board"]);
    expect(toastError).toHaveBeenCalledOnce();
  });

  it("stays Excalidraw's when it is a picture with no scene in it, its type read from its bytes", async () => {
    load.mockRejectedValueOnce(new Error("Image doesn't contain scene"));
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    await drag("drop", "canvas", BARE, [new File([bytes], "photo.jpg", { type: "image/jpeg" })]);
    expect(load.mock.calls[0][0].type).toBe("image/png");
    expect(reached).toHaveBeenCalledOnce();
    expect(reached.mock.calls[0][0]).toMatchObject({ name: "photo.jpg", type: "image/png" });
  });

  it("goes nowhere when the canvas has no use for it", async () => {
    load.mockRejectedValueOnce(new Error("Error: invalid file"));
    await drag("drop", "canvas", BARE, [new File(["x"], "notes.txt", { type: "text/plain" })]);
    expect(reached).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Could not add notes.txt to the canvas", expect.anything());
  });
});

it("a file dropped beside the canvas is not opened by the browser in the app's place", async () => {
  expect(await drag("dragover", "aside", BARE)).toEqual({ kept: true, effect: "none" });
  expect((await drag("drop", "aside", BARE)).kept).toBe(true);
  expect(toastError).not.toHaveBeenCalled();
});
