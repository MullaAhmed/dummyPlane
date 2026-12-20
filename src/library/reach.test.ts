import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

/*
 * Nothing of the Library may reach an agent: not its tools (they run in this very window), not a launch, not a mission.
 * The day the user can approve an item, what approves it lives in this folder too, so this stays true of it.
 */

const SRC = resolve(__dirname, "..");

/** Every source file but the tests, from `src`. */
const files = new Set(
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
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

function reachedFrom(entry: string): string[] {
  const seen = new Set<string>([entry]);
  for (const file of seen) for (const next of named(file)) seen.add(next);
  return [...seen];
}

describe("what agents can reach", () => {
  it.each(["mcp/router.ts", "nodes/terminal/session.ts", "engine/chatSession.ts", "mission/launch.ts"])("%s leads to nothing of the Library", (entry) => {
    const reached = reachedFrom(entry);
    // It does follow them: else this would pass on nothing.
    expect(reached.length).toBeGreaterThan(50);
    expect(reached.filter((file) => file.startsWith("library/"))).toEqual([]);
  });

  it("names the Library's commands in one file only", () => {
    const naming = [...files].filter((file) => /["'`]library_/.test(textOf(file)));
    expect(naming).toEqual(["library/ipc.ts"]);
  });
});
