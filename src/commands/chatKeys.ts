import { createStore } from "zustand";
import { engineLink } from "@/engine/link";
import { messages } from "@/i18n";
import { commandsMessages } from "./messages";
import DEFAULT_KEYS from "../../t3/default-keys.json";
import { commandHidden } from "../../t3/shown";
import { isPageShortcut } from "./pageShortcuts";
import type { Shortcut } from "./shortcuts";

/*
 * The Chat view's keys, in the app's one list of shortcuts: which the page binds, and changing them. The engine keeps them
 * (its keybindings file); the page follows a change by itself. A key dummyPlane takes in its window (`./pageShortcuts`) is
 * no action's in the page, so it is not listed as one.
 */

/** On a Mac "mod" is Command; everywhere else it is Ctrl. */
const onMac = () => typeof navigator !== "undefined" && /macintosh|mac os/i.test(navigator.userAgent);

/** One key of one action: `when` is the page's condition for it, "" for always. */
export interface ChatKey {
  command: string;
  key: string;
  when: string;
}

interface Parts {
  key: string;
  modKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

type When = { type: "identifier"; name: string } | { type: "not"; node: When } | { type: "and" | "or"; left: When; right: When };

export interface ResolvedKey {
  command: string;
  shortcut: Parts;
  whenAst?: When;
}

const wrapped = (node: When): string => (node.type === "identifier" || node.type === "not" ? expression(node) : `(${expression(node)})`);

/** A condition as the engine takes it back (upstream's writing of it). */
export function expression(node: When | undefined): string {
  if (!node) return "";
  if (node.type === "identifier") return node.name;
  if (node.type === "not") return `!${wrapped(node.node)}`;
  return `${wrapped(node.left)} ${node.type === "and" ? "&&" : "||"} ${wrapped(node.right)}`;
}

/** A condition written as text, read as the engine reads it: `||` under `&&` under `!`. */
export function parseWhen(text: string): When | undefined {
  const tokens: string[] = text.match(/&&|\|\||!|\(|\)|[^\s&|!()]+/g) ?? [];
  let at = 0;
  const either = (): When => {
    let node = both();
    while (tokens[at] === "||") {
      at++;
      node = { type: "or", left: node, right: both() };
    }
    return node;
  };
  const both = (): When => {
    let node = one();
    while (tokens[at] === "&&") {
      at++;
      node = { type: "and", left: node, right: one() };
    }
    return node;
  };
  const one = (): When => {
    const token = tokens[at++] ?? "";
    if (token === "!") return { type: "not", node: one() };
    if (token !== "(") return { type: "identifier", name: token };
    const inner = either();
    at++;
    return inner;
  };
  return tokens.length > 0 ? either() : undefined;
}

/** A condition in one writing, so that two of them compare: the engine's brackets are not the shipped text's. */
const canonical = (when: string) => expression(parseWhen(when));

const written = ({ key, modKey, metaKey, ctrlKey, altKey, shiftKey }: Parts): string =>
  [modKey && "mod", metaKey && "meta", ctrlKey && "ctrl", altKey && "alt", shiftKey && "shift", key === " " ? "space" : key === "escape" ? "esc" : key].filter(Boolean).join("+");

export const keysOf = (resolved: readonly ResolvedKey[]): ChatKey[] => resolved.map((one) => ({ command: one.command, key: written(one.shortcut), when: expression(one.whenAst) }));

const NAMED: Readonly<Record<string, string>> = { esc: "Escape", space: "Space", enter: "Enter", tab: "Tab", arrowup: "Up", arrowdown: "Down", arrowleft: "Left", arrowright: "Right", pageup: "Page Up", pagedown: "Page Down" };

/** A key as the app writes one: "Ctrl+Shift+K". */
export function keyWords(key: string): string {
  // The "+" key itself is written last, after the "+" that joins: "mod++".
  const parts = key.endsWith("++") ? [...key.slice(0, -2).split("+"), "+"] : key.split("+");
  return parts
    .map((part) => (part === "mod" ? (onMac() ? "Cmd" : "Ctrl") : (NAMED[part] ?? part.charAt(0).toUpperCase() + part.slice(1))))
    .join("+");
}

/** The key a press records, as the engine writes it; null for a modifier alone or a key it cannot bind. */
export function recordedKey(event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string | null {
  const name = event.key.toLowerCase();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
  const token =
    digit ??
    (name === " " ? "space" : name === "escape" ? "esc" : name.length === 1 || /^f\d{1,2}$/.test(name) || /^(enter|tab|backspace|delete|home|end|pageup|pagedown|arrow(up|down|left|right))$/.test(name) ? name : null);
  if (token === null) return null;
  const mac = onMac();
  return [(mac ? event.metaKey : event.ctrlKey) && "mod", !mac && event.metaKey && "meta", mac && event.ctrlKey && "ctrl", event.altKey && "alt", event.shiftKey && "shift", token].filter(Boolean).join("+");
}

/** A shipped key as the engine's comes back (`written`): its modifiers in one order, "escape" as "esc". */
function asWritten(key: string): string {
  const parts = key.endsWith("++") ? [...key.slice(0, -2).split("+"), "+"] : key.split("+");
  const name = parts.pop()!;
  const held = (modifier: string) => parts.includes(modifier);
  return written({ key: name, modKey: held("mod"), metaKey: held("meta"), ctrlKey: held("ctrl"), altKey: held("alt"), shiftKey: held("shift") });
}

const defaults: readonly ChatKey[] = (DEFAULT_KEYS as { command: string; key: string; when?: string }[]).map(({ command, key, when }) => ({ command, key: asWritten(key), when: when ?? "" }));

/** Actions the page has that do nothing in the window: hidden ones (`t3/shown.ts`), and the keys of the page's own Usage. */
export const listed = (command: string) => !commandHidden(command) && (!command.startsWith("usage.") || command === "usage.open");

/** An action's name, in plain words; one nobody has worded yet keeps its own. */
export const commandWords = (command: string): string => messages(commandsMessages).shortcutsWindow.chat.actions[command] ?? command;

export interface ChatKeyRow {
  command: string;
  label: string;
  keys: ChatKey[];
  /** Not as the page ships it: "Reset" goes back. */
  changed: boolean;
}

const same = (a: readonly ChatKey[], b: readonly ChatKey[]) => {
  const lines = (keys: readonly ChatKey[]) => keys.map((one) => `${one.key} ${canonical(one.when)}`).sort().join("\n");
  return lines(a) === lines(b);
};

/** A row for each action, in the order the page ships them, then what was bound besides. */
export function keyRows(bound: readonly ChatKey[]): ChatKeyRow[] {
  const commands = [...new Set([...defaults, ...bound].map((one) => one.command))].filter(listed);
  return commands.flatMap((command) => {
    const own = bound.filter((one) => one.command === command);
    const shipped = defaults.filter((one) => one.command === command);
    // Keys for the page's desktop app alone never fire in this window.
    if (own.length > 0 && own.every((one) => /(^|[^!])isDesktop/.test(one.when))) return [];
    const keys = own.filter((one) => !isPageShortcut(keyWords(one.key) as Shortcut));
    return [{ command, label: commandWords(command), keys, changed: !same(own, shipped) }];
  });
}

export const chatKeysStore = createStore<{ bound: ChatKey[] | null }>()(() => ({ bound: null }));

const take = (answer: unknown) => {
  const { keybindings } = (answer ?? {}) as { keybindings?: ResolvedKey[] };
  if (Array.isArray(keybindings)) chatKeysStore.setState({ bound: keysOf(keybindings) });
};

export async function readChatKeys() {
  const connection = engineLink.connection;
  if (!connection) return;
  try {
    take(await connection.call("server.getConfig", {}));
  } catch (error) {
    console.warn("the Chat view's keys not read", error);
  }
}

const target = ({ command, key, when }: ChatKey) => ({ command, key, ...(when ? { when } : {}) });

async function call(method: "server.upsertKeybinding" | "server.removeKeybinding", input: object) {
  const connection = engineLink.connection;
  if (!connection) throw new Error("the chat engine is not reached");
  take(await connection.call(method, input));
}

/** `key` for the action, in place of `old` (its condition kept), or as a first one. */
export const bindKey = (command: string, key: string, old: ChatKey | null) =>
  call("server.upsertKeybinding", { ...target({ command, key, when: old?.when ?? "" }), ...(old ? { replace: target(old) } : {}) });

/** The action's keys as the page ships them: those written first, then what is not among them taken away. */
export async function resetKeys(command: string) {
  const shipped = defaults.filter((one) => one.command === command);
  const has = (list: readonly ChatKey[], one: ChatKey) => list.some((other) => other.key === one.key && canonical(other.when) === canonical(one.when));
  for (const one of shipped) if (!has(chatKeysStore.getState().bound ?? [], one)) await call("server.upsertKeybinding", target(one));
  for (const one of (chatKeysStore.getState().bound ?? []).filter((one) => one.command === command)) if (!has(shipped, one)) await call("server.removeKeybinding", target(one));
}
