// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChatCommand } from "@/engine/commandList";
import type { ProjectFile } from "@/engine/projectFiles";
import { ChatBody } from "./ChatBody";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COMMANDS: ChatCommand[] = [
  { name: "compact", description: "Free up room", skill: false },
  { name: "context", description: "What fills it", skill: false },
  { name: "review", description: "Review the diff", skill: true },
  { name: "code-review", skill: true },
];

let root: Root;
let host: HTMLDivElement;
let load: ReturnType<typeof vi.fn<() => Promise<readonly ChatCommand[]>>>;
const actions = actionsOf();
const findFiles = vi.fn<(query: string) => Promise<readonly ProjectFile[]>>();
const FILES: ProjectFile[] = [{ path: "src/auth/guard.ts", folder: false }, { path: "src/auth", folder: true }];

function Chat({ online = true }: { online?: boolean }) {
  const [draft, setDraft] = useState("");
  return <ChatBody shown={shownOf({ draft, link: { state: online ? "ready" : "reconnecting" } })} actions={{ ...actions, setDraft, commands: load, findFiles }} />;
}

const field = () => host.querySelector("textarea")!;
const rows = () => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => rows().map((row) => row.querySelector("span")!.textContent);
const picked = () => host.querySelector('[aria-selected="true"] span')?.textContent;
const menu = () => host.querySelector("[data-chat-commands]");
const type = (text: string, at = text.length) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), text);
    field().setSelectionRange(at, at);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const press = (key: string, more: KeyboardEventInit = {}) => act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })));

beforeEach(async () => {
  vi.clearAllMocks();
  findFiles.mockResolvedValue(FILES);
  load = vi.fn(() => Promise.resolve(COMMANDS));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<Chat />));
  await act(async () => field().focus());
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("opens on a slash at the start of a message, narrows as one types, and nowhere else", async () => {
  await type("/");
  expect(names()).toEqual(["/compact", "/context", "/review", "/code-review"]);
  await type("/rev");
  expect(names()).toEqual(["/review", "/code-review"]);
  await type("/zzz");
  expect(menu()).toBeNull();
  await type("look at /rev");
  expect(menu()).toBeNull();
  await type("/usr/bin");
  expect(menu()).toBeNull();
  await type("/review the tests");
  expect(menu()).toBeNull();
});

it("is walked with the arrows and picked with Enter or Tab, which then sends nothing", async () => {
  await type("/co");
  expect(picked()).toBe("/compact");
  await press("ArrowDown");
  expect(picked()).toBe("/context");
  await press("ArrowUp");
  await press("ArrowUp");
  expect(picked()).toBe("/code-review");
  await press("Enter");
  expect(field().value).toBe("/code-review ");
  expect(menu()).toBeNull();
  expect(actions.send).not.toHaveBeenCalled();
  await type("/cont");
  await press("Tab");
  expect(field().value).toBe("/context ");
  await press("Enter");
  expect(actions.send).toHaveBeenCalledTimes(1);
});

it("sends a name typed whole at Enter", async () => {
  await type("/review");
  expect(picked()).toBe("/review");
  await press("Enter");
  expect(actions.send).toHaveBeenCalledTimes(1);
});

it("closes at Escape and leaves the field its words and the keyboard; the next Escape leaves the field", async () => {
  await type("/co");
  await press("Escape");
  expect(menu()).toBeNull();
  expect(document.activeElement).toBe(field());
  expect(actions.leave).not.toHaveBeenCalled();
  // Still closed while the same word is typed.
  await type("/com");
  expect(menu()).toBeNull();
  await press("Escape");
  expect(actions.leave).toHaveBeenCalled();
  await act(async () => field().focus());
  await type("");
  await type("/");
  expect(menu()).not.toBeNull();
});

it("is picked with the mouse, the words after it kept", async () => {
  await type("/co the plan", 3);
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  await act(async () => void rows()[1].dispatchEvent(press));
  expect(press.defaultPrevented).toBe(true);
  expect(field().value).toBe("/context the plan");
});

it("says it is reading them, and that they could not be read, a typed one still sent", async () => {
  let fail: (error: Error) => void = () => undefined;
  load = vi.fn(() => new Promise<readonly ChatCommand[]>((_, reject) => (fail = reject)));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await act(async () => root.render(<Chat key="again" />));
  await act(async () => field().focus());
  await type("/comp");
  expect(menu()!.textContent).toContain("Reading");
  await act(async () => fail(new Error("no")));
  expect(menu()!.textContent).toContain("could not be read");
  await press("Enter");
  expect(actions.send).toHaveBeenCalledTimes(1);
});

it("offers nothing while the engine is out of reach", async () => {
  await act(async () => root.render(<Chat online={false} />));
  await type("/");
  expect(menu()).toBeNull();
  expect(load).not.toHaveBeenCalled();
});

const searched = () => act(async () => void (await new Promise((done) => setTimeout(done, 150))));

it("offers the chat's files after an @ anywhere, and names the one picked as the Chat view does", async () => {
  await type("Look at @gua and tell", 12);
  await searched();
  expect(findFiles).toHaveBeenCalledExactlyOnceWith("gua");
  expect(rows().map((row) => row.textContent)).toEqual(["guard.tssrc/auth", "authsrcFolder"]);
  await press("Enter");
  expect(field().value).toBe("Look at [guard.ts](src/auth/guard.ts) and tell");
  expect(menu()).toBeNull();
  expect(actions.send).not.toHaveBeenCalled();
});

it("picks none of the files found for the letters before, and closes when nothing fits", async () => {
  await type("@g");
  await searched();
  await type("@gx");
  await press("Enter");
  expect(field().value).toBe("@gx");
  expect(actions.send).not.toHaveBeenCalled();
  findFiles.mockResolvedValue([]);
  await type("@gxy");
  await searched();
  expect(menu()).toBeNull();
  await press("Enter");
  expect(actions.send).toHaveBeenCalledTimes(1);
});

it("says that the files could not be searched", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  findFiles.mockRejectedValue(new Error("no"));
  await type("@");
  await searched();
  expect(menu()!.textContent).toContain("could not be searched");
});

it("offers the skills alone after a $ anywhere, and none for an amount of money", async () => {
  await type("Then $rev");
  expect(names()).toEqual(["$review", "$code-review"]);
  await press("Tab");
  expect(field().value).toBe("Then $review ");
  await type("It costs $20");
  expect(menu()).toBeNull();
});
