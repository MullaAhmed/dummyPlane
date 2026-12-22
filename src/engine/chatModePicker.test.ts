/** No agent's tool sets a chat's mode: followed through the imports, as `library/reach.test.ts` does. */
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

const SRC = resolve(__dirname, "..");
const PICKER = "engine/chatModePicker.ts";

const files = new Set(
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => relative(SRC, join(entry.parentPath, entry.name)).replace(/\\/g, "/")),
);
const textOf = (file: string) => readFileSync(join(SRC, file), "utf8");

function named(file: string): string[] {
  return [...textOf(file).matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["']([^"']+)["']/g)].flatMap(([, name]) => {
    const base = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? posix.join(posix.dirname(file), name) : null;
    const found = base === null ? undefined : ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((path) => files.has(path));
    return found ? [found] : [];
  });
}

function reachedFrom(entry: string): string[] {
  const seen = new Set<string>([entry]);
  for (const file of seen) for (const next of named(file)) seen.add(next);
  return [...seen];
}

describe("a chat's mode", () => {
  it.each(["mcp/router.ts", "mission/launch.ts"])("%s leads to nothing that changes it", (entry) => {
    const reached = reachedFrom(entry);
    expect(reached.length).toBeGreaterThan(50);
    expect(reached).not.toContain(PICKER);
  });

  // And the first mode of a Claude session the engine imports, before it is any node's chat (`./sessions.ts`): never
  // above the terminal it was, nor above the agent that opens it; those the import brings besides are made to ask.
  it("is changed in one file only", () => {
    expect([...files].filter((file) => /thread\.(runtime|interaction)-mode\.set/.test(textOf(file)))).toEqual([PICKER, "engine/sessions.ts"]);
  });

  it("takes no next mode from any other file: the watcher sends whatever a card keeps", () => {
    expect([...files].filter((file) => /\bengine:\s*\{[^{}]*\bnext\b/.test(textOf(file)))).toEqual([PICKER]);
  });
});
