// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { chatStore } from "@/engine/chatStore";
import type { Read } from "@/engine/code/calls";
import { changesOf, type Changes } from "@/engine/code/changes";
import { emptyChat } from "@/engine/reducer";
import { rereadChatSettings } from "@/settings/chatSettings";
import { nodesStore } from "@/store/nodes";
import { besideStore } from "../besideStore";
import ChangesPane from "./ChangesPane";
import { changesStore } from "./changesStore";

vi.mock("@excalidraw/excalidraw", () => ({}));
const engine = vi.hoisted(() => ({ all: vi.fn(), turn: vi.fn(), send: vi.fn() }));
vi.mock("@/engine/code/chat", () => ({ allChangesOfChat: engine.all, turnChangesOfChat: engine.turn }));
vi.mock("@/engine/chatSession", () => ({ sendChat: engine.send }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATCH = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
 export {};
`;
const NEW_FILE = `diff --git a/docs/new.md b/docs/new.md
new file mode 100644
--- /dev/null
+++ b/docs/new.md
@@ -0,0 +1,1 @@
+hello
`;
const BINARY = `diff --git a/logo.png b/logo.png
index 1111111..2222222 100644
Binary files a/logo.png and b/logo.png differ
`;

const ok = (diff: string, more: object = {}): Read<Changes> => ({ ok: true, value: changesOf({ diff, ...more }) });
const checkpoint = (turn: number, files = 1, status = "ready") => ({
  id: `cp-${turn}`,
  appRunOrdinal: turn,
  runId: `run-${turn}`,
  status,
  files: Array.from({ length: files }, (_, i) => ({ path: `f${i}.ts`, kind: "modified", additions: 1, deletions: 0 })),
});

function turns(...list: ReturnType<typeof checkpoint>[]) {
  chatStore.getState().update("n", (chat) => ({ ...chat, records: { ...chat.records, checkpoints: Object.fromEntries(list.map((one) => [one.id, one])) } }));
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  engine.all.mockReset().mockResolvedValue(ok(PATCH));
  engine.turn.mockReset().mockResolvedValue(ok(NEW_FILE));
  engine.send.mockReset().mockResolvedValue(true);
  besideStore.setState({ pane: "changes", turn: null });
  localStorage.clear();
  rereadChatSettings();
  changesStore.setState({ comments: {} });
  chatStore.setState({ chats: { n: emptyChat }, links: { n: { state: "ready" } } });
  nodesStore.setState({ nodes: { n: { workspaceId: "w", kind: "terminal", payload: { name: "Quill", agent: "claude", title: "Quill", cwd: "C:/example-project", shell: "default", command: "" } } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const draw = () =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <ChangesPane nodeId="n" />
      </TooltipProvider>,
    ),
  );
const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const click = (element: Element, init: MouseEventInit = {}) => act(async () => void element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
const key = (element: Element, name: string, init: KeyboardEventInit = {}) => act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })));
const button = (text: string) => all<HTMLButtonElement>("button").find((b) => b.textContent?.trim() === text)!;
/** The code lines of the diff shown, in order. */
const cells = () => all("[data-diff-cell]");
async function type(text: string) {
  const field = one<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(field, "Enter");
}

describe("the states", () => {
  it("says there is no change before the first turn, and asks the engine nothing", async () => {
    await draw();
    expect(host.textContent).toContain("No change yet");
    expect(engine.all).not.toHaveBeenCalled();
  });

  it("says a folder that is no Git repository", async () => {
    turns(checkpoint(1, 0, "missing"));
    await draw();
    expect(host.textContent).toContain("This folder is not a Git repository");
    expect(engine.all).not.toHaveBeenCalled();
  });

  it("says it is reading, then why it could not, with a way to try again", async () => {
    let answer!: (read: Read<Changes>) => void;
    engine.all.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    turns(checkpoint(1));
    await draw();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(host.textContent).toContain("Reading the changes…");
    await act(async () => answer({ ok: false, message: "git exited with 128" }));
    expect(host.textContent).toContain("Could not read the changes");
    expect(host.textContent).toContain("git exited with 128");
    engine.all.mockResolvedValue(ok(PATCH));
    await click(button("Try again"));
    expect(cells()).toHaveLength(5);
  });

  it("says it is not connected, and reads once the chat is", async () => {
    engine.all.mockResolvedValue({ ok: false, message: "The engine is not connected", reason: "not-connected" });
    chatStore.setState({ links: { n: { state: "reconnecting" } } });
    turns(checkpoint(1));
    await draw();
    expect(host.textContent).toContain("Not connected to the engine");
    // Nothing to try while it is not: no button that would do nothing.
    expect(button("Try again")).toBeUndefined();
    engine.all.mockResolvedValue(ok(PATCH));
    await act(async () => chatStore.setState({ links: { n: { state: "ready" } } }));
    expect(cells()).toHaveLength(5);
  });

  it("tells no change from only spaces", async () => {
    engine.all.mockResolvedValue(ok(""));
    turns(checkpoint(1));
    await draw();
    expect(host.textContent).toContain("No change");
    await click(button("Hide spaces"));
    expect(engine.all).toHaveBeenLastCalledWith("n", true);
    expect(host.textContent).toContain("Only spaces changed");
    await click(button("Show them"));
    expect(engine.all).toHaveBeenLastCalledWith("n", false);
  });

  it("heads with the figures, lists each file with its letter and word, and says a cut diff and a binary file", async () => {
    engine.all.mockResolvedValue({ ok: true, value: { ...changesOf({ diff: PATCH + NEW_FILE + BINARY }), truncated: true } });
    turns(checkpoint(1, 3));
    await draw();
    expect(one("[data-changes-figures]")!.textContent).toBe("3 files +3 −1");
    expect(host.textContent).toContain("Some files may be missing: the changes are over 10 MB");
    // In the engine's review order; a file just changed says so to a screen reader alone.
    expect(all("nav [data-file]").map((row) => row.textContent)).toEqual(["Anew.mdaddeddocs+1 −0", "Mmodifiedlogo.pngbinary+0 −0", "Mmodifieda.tssrc+2 −1"]);
    await click(one('[data-file="logo.png"]')!);
    expect(host.textContent).toContain("Binary file: no diff to show");
  });

  it("names another repository over its files, and gives the agent the path from its folder", async () => {
    engine.all.mockResolvedValue(ok(PATCH, { repositories: [{ name: "vendor-lib", relativePath: "libs/vendor", diff: NEW_FILE }] }));
    turns(checkpoint(1, 2));
    await draw();
    expect(one('nav section[aria-label="vendor-lib"] p')!.textContent).toBe("vendor-lib");
    await click(one('[data-file="libs/vendor/docs/new.md"]')!);
    await click(cells()[0]);
    await type("Say what it is");
    await click(one("[data-send-comments]")!);
    expect(engine.send).toHaveBeenCalledWith("n", "libs/vendor/docs/new.md, +1: Say what it is\n```diff\n@@ -0,0 +1,1 @@\n+hello\n```");
  });
});

describe("the turns", () => {
  it("offers up to three as buttons, newest first, and reads the one picked", async () => {
    turns(checkpoint(1), checkpoint(2), checkpoint(3, 0));
    await draw();
    expect(all('[aria-label="Which changes"] button').map((b) => b.textContent)).toEqual(["All of it", "Turn 2", "Turn 1"]);
    await click(button("Turn 1"));
    expect(engine.turn).toHaveBeenCalledWith("n", 1, false);
    expect(one('[data-file="docs/new.md"]')).not.toBeNull();
    await click(button("All of it"));
    expect(one('[data-file="src/a.ts"]')).not.toBeNull();
  });

  it("puts more than three in a menu, and follows the turn a line of the conversation asks for", async () => {
    turns(checkpoint(1), checkpoint(2), checkpoint(3), checkpoint(4));
    await draw();
    expect(one("[data-turn-menu]")).not.toBeNull();
    await act(async () => besideStore.setState({ turn: 3 }));
    expect(engine.turn).toHaveBeenCalledWith("n", 3, false);
    expect(one("[data-turn-menu]")!.textContent).toContain("Turn 3");
    // A turn a rewind took away: all of it.
    await act(async () => besideStore.setState({ turn: 9 }));
    expect(one("[data-turn-menu]")!.textContent).toContain("All of it");
  });

  it("drops an answer that comes after another was asked for", async () => {
    const answers: ((read: Read<Changes>) => void)[] = [];
    const late = () => new Promise<Read<Changes>>((resolve) => answers.push(resolve));
    engine.all.mockImplementation(late);
    engine.turn.mockImplementation(late);
    turns(checkpoint(1), checkpoint(2));
    await draw();
    await click(button("Turn 1"));
    await act(async () => answers[1](ok(NEW_FILE)));
    await act(async () => answers[0](ok(PATCH)));
    expect(one('[data-file="docs/new.md"]')).not.toBeNull();
    expect(one('[data-file="src/a.ts"]')).toBeNull();
  });

  it("reads again when a turn ends, the old changes on screen meanwhile, the file and place kept", async () => {
    engine.all.mockResolvedValue(ok(PATCH + NEW_FILE));
    turns(checkpoint(1));
    await draw();
    await click(one('[data-file="docs/new.md"]')!);
    let answer!: (read: Read<Changes>) => void;
    engine.all.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await act(async () => turns(checkpoint(1), checkpoint(2)));
    expect(engine.all).toHaveBeenCalledTimes(2);
    expect(one('[data-diff-of="docs/new.md"]')).not.toBeNull();
    await act(async () => answer(ok(PATCH + NEW_FILE)));
    expect(one('[data-diff-of="docs/new.md"]')).not.toBeNull();
  });
});

describe("comments", () => {
  beforeEach(() => turns(checkpoint(1)));

  it("is written on a line, stands under it, and can be changed and removed", async () => {
    await draw();
    await click(cells()[2]);
    expect(one("input")!.getAttribute("aria-label")).toBe("Comment on +2");
    await type("Why three");
    const note = () => one("[data-comment]")!;
    expect(note().textContent).toContain("Why three");
    expect(note().closest('[role="row"]')!.previousElementSibling!.textContent).toContain("const b = 3;");
    await click(button("Edit"));
    expect(one<HTMLInputElement>("input")!.value).toBe("Why three");
    await type("Why not two");
    expect(note().textContent).toContain("Why not two");
    await click(button("Remove"));
    expect(one("[data-comment]")).toBeNull();
    expect(one("[data-comments]")).toBeNull();
  });

  it("covers several lines with Shift and the arrows, and Escape lets a pick go without closing the pane", async () => {
    await draw();
    cells()[2].focus();
    await key(cells()[2], "ArrowDown", { shiftKey: true });
    expect(all("[data-picked]")).toHaveLength(2);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => void cells()[3].dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(all("[data-picked]")).toHaveLength(0);
    cells()[2].focus();
    await key(cells()[2], "ArrowDown", { shiftKey: true });
    await key(cells()[3], "Enter");
    expect(one("input")!.getAttribute("aria-label")).toBe("Comment on +2 to +3");
  });

  it("covers the lines dragged over by their numbers", async () => {
    await draw();
    const gutter = (i: number) => cells()[i].firstElementChild!;
    await act(async () => void gutter(1).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 })));
    await act(async () => void cells()[3].parentElement!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })));
    await act(async () => void window.dispatchEvent(new PointerEvent("pointerup")));
    expect(one("input")!.getAttribute("aria-label")).toBe("Comment on 2 to 3");
  });

  it("is sent whole to the agent with the others, then cleared", async () => {
    await draw();
    cells()[2].focus();
    await key(cells()[2], "ArrowDown", { shiftKey: true });
    await key(cells()[3], "Enter");
    await type("Name these");
    await click(cells()[0]);
    await type("Keep this");
    expect(one("[data-comments]")!.textContent).toContain("2 comments");
    await click(one("[data-send-comments]")!);
    expect(one("[data-send-comments]")).toBeNull();
    expect(engine.send).toHaveBeenCalledExactlyOnceWith("n", "src/a.ts, +2 to +3: Name these\n```diff\n@@ -2,0 +2,2 @@\n+const b = 3;\n+const c = 4;\n```\n\nsrc/a.ts, 1: Keep this\n```diff\n@@ -1,1 +1,1 @@\n const a = 1;\n```");
  });

  it("stays when the send does not arrive, and says so", async () => {
    engine.send.mockResolvedValue(false);
    await draw();
    await click(cells()[0]);
    await type("Keep this");
    expect(one("[data-send-comments]")!.textContent).toBe("Send to Quill");
    await click(one("[data-send-comments]")!);
    expect(one('[role="alert"]')!.textContent).toBe("Could not send them. The comments are kept");
    expect(changesStore.getState().comments.n).toHaveLength(1);
  });

  it("holds the reading while one is being written, and stays for the chat when the pane goes and comes back", async () => {
    await draw();
    await click(cells()[0]);
    await act(async () => turns(checkpoint(1), checkpoint(2)));
    expect(engine.all).toHaveBeenCalledTimes(1);
    await type("Kept");
    expect(engine.all).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
    root = createRoot(host);
    await draw();
    expect(one("[data-comment]")!.textContent).toContain("Kept");
  });

  it("says when its code changed, in the changes it was written under only", async () => {
    await draw();
    await click(cells()[2]);
    await type("Why three");
    engine.turn.mockResolvedValue(ok(NEW_FILE));
    await click(button("Turn 1"));
    // Another scope: not said to be gone.
    expect(one("[data-gone]")).toBeNull();
    expect(one("[data-comments]")!.textContent).toContain("1 comment");
    engine.all.mockResolvedValue(ok(PATCH.replace("+const b = 3;", "+const b = 30;")));
    await click(button("All of it"));
    expect(one("[data-gone]")!.textContent).toBe("The code has changed");
    await click(one("[data-send-comments]")!);
    expect(engine.send.mock.calls[0][1]).toContain("+const b = 3;");
  });
});

describe("a lost connection, a read that fails", () => {
  const link = (state: "ready" | "reconnecting") => act(async () => chatStore.setState({ links: { n: { state } } }));

  it("keeps what was read while not connected, reads nothing, and reads again once back", async () => {
    turns(checkpoint(1));
    await draw();
    await link("reconnecting");
    expect(one("[data-diff-of]")).not.toBeNull();
    expect(host.textContent).not.toContain("Not connected");
    await click(one("[aria-label='Read the changes again']")!);
    expect(engine.all).toHaveBeenCalledTimes(1);
    await link("ready");
    expect(engine.all).toHaveBeenCalledTimes(2);
    expect(one("[data-diff-of]")).not.toBeNull();
  });

  it("says it is not connected for what it never read", async () => {
    turns(checkpoint(1), checkpoint(2));
    await draw();
    await link("reconnecting");
    await click(button("Turn 1"));
    expect(host.textContent).toContain("Not connected to the engine");
  });

  it("says a refresh that failed over what is shown, until one works", async () => {
    turns(checkpoint(1));
    await draw();
    engine.all.mockResolvedValueOnce({ ok: false, message: "index is locked" });
    await click(one("[aria-label='Read the changes again']")!);
    expect(host.textContent).toContain("index is locked");
    expect(one("[data-diff-of]")).not.toBeNull();
    await click(button("Try again"));
    expect(host.textContent).not.toContain("index is locked");
  });
});
