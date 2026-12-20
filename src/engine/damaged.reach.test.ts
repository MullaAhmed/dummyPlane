import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

/*
 * Only the person answers a database that stopped the engine: bringing a copy back and beginning with no chats both move
 * it aside. Nothing an agent, a tool, the Decider, a mission or a command of the palette runs may reach the file that asks.
 */

const SRC = resolve(__dirname, "..");
const ANSWERS = "engine/damaged.ts";

const files = new Set(
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name))
    .map((entry) => relative(SRC, join(entry.parentPath, entry.name)).replace(/\\/g, "/")),
);

const texts = new Map<string, string>();
function textOf(file: string): string {
  const text = texts.get(file) ?? readFileSync(join(SRC, file), "utf8");
  texts.set(file, text);
  return text;
}

/** Every module `file` names: imports, re-exports, bare imports and `import()`. Types count too, which is stricter. */
function named(file: string): string[] {
  return [...textOf(file).matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["']([^"']+)["']/g)].flatMap(([, name]) => {
    const base = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? posix.join(posix.dirname(file), name) : null;
    const found = base === null ? undefined : ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((path) => files.has(path));
    return found ? [found] : [];
  });
}

/** The shortest way from any of `entries` to each file they reach. */
function reachedFrom(entries: string[]): Map<string, string | null> {
  const from = new Map<string, string | null>(entries.map((entry) => [entry, null]));
  for (const [file] of from) for (const next of named(file)) if (!from.has(next)) from.set(next, file);
  return from;
}

const naming = (words: RegExp) => [...files].filter((file) => words.test(textOf(file))).sort();

describe("the two answers to a refused database", () => {
  it("are asked of the app by one file", () => {
    expect(naming(/["'`]engine_(restore_copy|begin_anew)["'`]/)).toEqual(["ipc/engine.ts"]);
    expect(naming(/\b(engineRestoreCopy|engineBeginAnew)\b/)).toEqual([ANSWERS, "ipc/engine.ts"]);
  });

  it("are out of reach of the tools, the agents, the Decider, the missions and the commands", () => {
    const entries = [...files].filter((file) => /^(mcp|agents|commands|autonomy|mission|engine\/together)\//.test(file));
    const reached = reachedFrom([...entries, "engine/chatSession.ts", "nodes/terminal/session.ts"]);
    // It does follow them: else this would pass on nothing.
    expect(reached.size).toBeGreaterThan(200);
    expect(reached.has("ipc/engine.ts")).toBe(true);
    const way: string[] = [];
    for (let file: string | null | undefined = reached.has(ANSWERS) ? ANSWERS : null; file; file = reached.get(file)) way.unshift(file);
    expect(way).toEqual([]);
  });
});
