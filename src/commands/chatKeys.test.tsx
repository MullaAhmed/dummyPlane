// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DEFAULT_KEYS from "../../t3/default-keys.json";
import KEY_COMMANDS from "../../t3/key-commands.json";
import { chatKeysStore, commandWords, expression, keyRows, keysOf, keyWords, listed, parseWhen, recordedKey, type ResolvedKey } from "./chatKeys";
import { ShortcutsChatKeys } from "./ShortcutsChatKeys";

const parts = (key: string, mod = true, shift = false) => ({ key, modKey: mod, metaKey: false, ctrlKey: false, altKey: false, shiftKey: shift });
/** What the engine holds: a new chat on its shipped key, the sidebar's moved. */
let held: ResolvedKey[];
const calls: [string, Record<string, unknown>][] = [];

vi.mock("@/engine/link", () => ({
  engineLink: {
    want: () => undefined,
    onChange: () => () => undefined,
    connection: {
      call: async (method: string, input: Record<string, unknown>) => {
        calls.push([method, input]);
        return { keybindings: held };
      },
    },
  },
}));

describe("the Chat view's keys", () => {
  it("writes a key and a condition as the engine takes them, and as a person reads them", () => {
    expect(keysOf([{ command: "a", shortcut: parts("k", true, true), whenAst: { type: "and", left: { type: "identifier", name: "x" }, right: { type: "not", node: { type: "identifier", name: "y" } } } }])).toEqual([{ command: "a", key: "mod+shift+k", when: "x && !y" }]);
    expect(expression({ type: "not", node: { type: "or", left: { type: "identifier", name: "a" }, right: { type: "identifier", name: "b" } } })).toBe("!(a || b)");
    expect(keyWords("mod+shift+arrowup")).toBe("Ctrl+Shift+Up");
    expect(commandWords("thread.previous")).toBe("Previous chat");
    expect(commandWords("preview.focusUrl")).toBe("Browser: go to the address");
  });

  it("takes the shipped keys, as the engine hands them back, for unchanged", () => {
    const shipped = DEFAULT_KEYS as { command: string; key: string; when?: string }[];
    // What the engine holds of a fresh install: each key and condition read, and written back in its own way.
    const bound = keysOf(
      shipped.map(({ command, key, when }) => {
        const held = key.endsWith("++") ? [...key.slice(0, -2).split("+"), "+"] : key.split("+");
        const name = held.pop()!;
        const shortcut = { key: name === "esc" ? "escape" : name, modKey: held.includes("mod"), metaKey: held.includes("meta"), ctrlKey: held.includes("ctrl"), altKey: held.includes("alt"), shiftKey: held.includes("shift") };
        return { command, shortcut, whenAst: parseWhen(when ?? "") };
      }),
    );
    expect(keyRows(bound).filter((row) => row.changed).map((row) => row.command)).toEqual([]);
    expect(keyWords("mod++")).toBe("Ctrl++");
  });

  it("has plain words of its own for every action it can list (`node t3/rows.mjs` after a sync)", () => {
    const actions = (KEY_COMMANDS as string[]).filter(listed);
    expect(actions.length).toBeGreaterThan(50);
    expect(actions.filter((command) => commandWords(command) === command)).toEqual([]);
    expect(new Set(actions.map(commandWords)).size).toBe(actions.length);
  });

  it("records a press, and nothing of a modifier alone", () => {
    const press = (key: string, code: string, held: Partial<KeyboardEvent> = {}) => recordedKey({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held });
    expect(press("K", "KeyK", { ctrlKey: true, shiftKey: true })).toBe("mod+shift+k");
    expect(press("!", "Digit1", { ctrlKey: true, shiftKey: true })).toBe("mod+shift+1");
    expect(press("Control", "ControlLeft", { ctrlKey: true })).toBeNull();
    expect(press("ArrowUp", "ArrowUp", { altKey: true })).toBe("alt+arrowup");
  });

  it("lists what the page can do here, without what dummyPlane hides or takes", () => {
    const rows = keyRows([
      { command: "filePicker.toggle", key: "mod+p", when: "" },
      { command: "terminal.split", key: "mod+d", when: "" },
      { command: "usage.cost", key: "c", when: "usagePageOpen" },
      { command: "thread.jump.1", key: "mod+1", when: "!modelPickerOpen && isDesktop" },
    ]);
    const by = Object.fromEntries(rows.map((row) => [row.command, row]));
    // Ctrl+P is dummyPlane's in its window: the action stays, without a key that would not reach it.
    expect(by["filePicker.toggle"]!.keys).toEqual([]);
    expect(by["terminal.split"]).toBeUndefined();
    expect(by["usage.cost"]).toBeUndefined();
    expect(by["thread.jump.1"]).toBeUndefined();
    expect(by["sidebar.toggle"]!.changed).toBe(true);
  });
});

describe("in the list of shortcuts", () => {
  let root: Root;
  const button = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
  const press = (element: Element) => act(async () => void (element as HTMLElement).click());

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    held = [
      { command: "chat.new", shortcut: parts("o", true, true) },
      { command: "sidebar.toggle", shortcut: parts("y") },
    ];
    calls.length = 0;
    chatKeysStore.setState({ bound: null });
    document.body.innerHTML = "<div></div>";
    root = createRoot(document.body.firstElementChild!);
    await act(async () => root.render(<ShortcutsChatKeys />));
  });
  afterEach(() => act(() => root.unmount()));

  it("changes a key by pressing the new one, Escape keeping the old", async () => {
    const chip = button("Change Show or hide the chat list, now Ctrl+Y");
    await press(chip);
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })));
    expect(calls.map(([method]) => method)).toEqual(["server.getConfig"]);
    await press(chip);
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "u", code: "KeyU", ctrlKey: true, bubbles: true, cancelable: true })));
    expect(calls.at(-1)).toEqual(["server.upsertKeybinding", { command: "sidebar.toggle", key: "mod+u", replace: { command: "sidebar.toggle", key: "mod+y" } }]);
  });

  it("goes back to the shipped key", async () => {
    await press(button("Reset Show or hide the chat list"));
    expect(calls.slice(1)).toEqual([
      ["server.upsertKeybinding", { command: "sidebar.toggle", key: "mod+b" }],
      ["server.removeKeybinding", { command: "sidebar.toggle", key: "mod+y" }],
    ]);
  });
});
