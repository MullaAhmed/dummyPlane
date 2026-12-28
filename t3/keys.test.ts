// @vitest-environment happy-dom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectClient } from "@/chat/client/bridge";
import { installShortcuts } from "@/commands/dispatch";
import type { Command } from "@/commands/command";
import { isTakenFromPage, PAGE_SHORTCUTS } from "@/commands/pageShortcuts";
import { applyEdits } from "./edits.mjs";
import { forwardShortcuts } from "./keys";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const PAGE = "http://dp-0123456789abcdef.localhost:5555/env/thread";
const ORIGIN = new URL(PAGE).origin;

const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  vi.restoreAllMocks();
});

/** The app: its shortcut listener with one command for each name, and its bridge to a page that holds the keyboard. */
function app() {
  const ran: string[] = [];
  const commands = [...PAGE_SHORTCUTS, "Ctrl+Shift+G" as const].map((shortcut) => ({ id: shortcut, shortcut, available: () => true, run: () => void ran.push(shortcut) }) as unknown as Command);
  const contentWindow = { postMessage: () => {} };
  const frame = { contentWindow, blur: vi.fn() } as unknown as HTMLIFrameElement;
  const focus = vi.spyOn(document, "activeElement", "get").mockReturnValue(frame);
  offs.push(installShortcuts(window, commands, () => ({ project: true, workspaceId: "w", terminalCount: 1, terminalId: null })), connectClient(frame, PAGE, "env"));
  const say = (data: object, source: unknown = contentWindow, origin = ORIGIN) => window.dispatchEvent(new MessageEvent("message", { source: source as Window, origin, data: { dpClient: true, ...data } }));
  return { ran, say, focus, frame };
}

/** The page: a window of its own, its keys forwarded. */
function page(framed: boolean, tell: (shortcut: string) => void) {
  const target = new EventTarget() as unknown as Window;
  offs.push(forwardShortcuts(target, { framed: () => framed, tell }));
  const press = (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, cancelable: true, ...more });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return press;
}

describe("dummyPlane's shortcuts with the keyboard in the Chat view's page", () => {
  it("runs the app's command for each, once, and keeps the key from the page", () => {
    const { ran, say } = app();
    const press = page(true, (shortcut) => say({ shortcut }));
    for (const shortcut of PAGE_SHORTCUTS) {
      const parts = shortcut.split("+");
      const keys = { ctrlKey: parts.includes("Ctrl"), shiftKey: parts.includes("Shift") };
      expect(press(parts.at(-1)!, keys), shortcut).toBe(true);
    }
    expect(ran).toEqual(PAGE_SHORTCUTS);
    // Held: consumed, not run again.
    expect(press("p", { ctrlKey: true, repeat: true })).toBe(true);
    expect(ran).toEqual(PAGE_SHORTCUTS);
  });

  it("leaves what types, copies, pastes, undoes and sends to the page", () => {
    const tell = vi.fn();
    const press = page(true, tell);
    for (const key of ["c", "v", "x", "z", "a", "b", "Enter"]) expect(press(key, { ctrlKey: true }), key).toBe(false);
    for (const key of ["a", "Enter", "Escape", "Tab"]) expect(press(key), key).toBe(false);
    expect(press("Enter", { shiftKey: true })).toBe(false);
    expect(press("g", { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(tell).not.toHaveBeenCalled();
  });

  it("forwards nothing out of the app's window", () => {
    const tell = vi.fn();
    expect(page(false, tell)("p", { ctrlKey: true })).toBe(false);
    expect(tell).not.toHaveBeenCalled();
  });

  it("presses only a name of the list, from its own page, while the keyboard is in it", () => {
    const { ran, say, focus } = app();
    for (const shortcut of ["Ctrl+Shift+G", "Ctrl+G", "project.close", 1, { toString: () => "Ctrl+P" }]) say({ shortcut });
    say({ shortcut: "Ctrl+P" }, { postMessage: () => {} });
    say({ shortcut: "Ctrl+P" }, undefined, "http://evil.localhost");
    focus.mockReturnValue(document.body);
    say({ shortcut: "Ctrl+P" });
    expect(ran).toEqual([]);
  });

  it("takes the keys' labels off the page's own actions, which a patch of upstream's asks", () => {
    const mod = (key: string, more = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, modKey: true, ...more });
    // thread.pin, composer.mode, threadPanel.toggle, filePicker.toggle, view.reopenClosed, modelPicker.toggle.
    for (const binding of [mod("p", { shiftKey: true }), mod("a", { shiftKey: true }), mod("b", { shiftKey: true }), mod("p"), mod("t", { shiftKey: true }), mod("m", { shiftKey: true })]) expect(isTakenFromPage(binding, false), binding.key).toBe(true);
    for (const binding of [mod("enter"), mod("z"), mod("b"), mod("g", { shiftKey: true }), mod("p", { altKey: true })]) expect(isTakenFromPage(binding, false), binding.key).toBe(false);
    // Cmd is no key of dummyPlane's.
    expect(isTakenFromPage(mod("p"), true)).toBe(false);

    const manifest = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8"));
    const path = "apps/web/src/keybindings.ts";
    const patch = manifest.patches[path];
    expect(patch.upstreamBlob).toBe(manifest.upstream[path]);
    const file = join(__dirname, "..", "vendor", "t3code", path);
    if (!existsSync(file)) return;
    const applied = applyEdits(readFileSync(file, "utf8").replace(/\r\n/g, "\n"), patch.edits);
    expect(applied.ok).toBe(true);
    expect(applied.code).toContain("dpBridge?.takes?.(one)");
  });
});
