import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

/*
 * Only the person lets agents use the browser: one file turns it on, at their click, and nothing an agent, the Decider,
 * a tool or a command of the palette runs may reach that file.
 */

const SRC = resolve(__dirname, "../../..");
const SWITCH = "chat/beside/browser/AgentAccess.tsx";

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

describe("the browser's switch", () => {
  it("is turned by one file", () => {
    const turning = [...files].filter((file) => /\bsetAgentBrowser\b/.test(textOf(file)));
    expect(turning.sort()).toEqual([SWITCH, "engine/browser/access.ts"]);
  });

  it("is out of reach of the agents' tools, the agents' own code and the commands", () => {
    const entries = [...files].filter((file) => /^(mcp|agents|commands|autonomy|mission)\//.test(file));
    const reached = reachedFrom([...entries, "engine/chatSession.ts", "nodes/terminal/session.ts"]);
    // It does follow them: else this would pass on nothing.
    expect(reached.size).toBeGreaterThan(200);
    const way: string[] = [];
    for (let file: string | null | undefined = reached.has(SWITCH) ? SWITCH : null; file; file = reached.get(file)) way.unshift(file);
    expect(way).toEqual([]);
  });
});
