/*
 * "Remove the engine" is the person's button: no tool of an agent leads to it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

const SRC = resolve(__dirname, "..");
const all = (root: string, kind: RegExp) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && kind.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replace(/\\/g, "/"));

const files = new Set(all(SRC, /\.tsx?$/).filter((file) => !/\.test\.tsx?$/.test(file)));
const textOf = (file: string) => readFileSync(join(SRC, file), "utf8");

/** Every module `file` names: imports, re-exports, bare imports and `import()`. */
function named(file: string): string[] {
  return [...textOf(file).matchAll(/(?:\bfrom|\bimport|\bimport\()\s*["']([^"']+)["']/g)].flatMap(([, name]) => {
    const base = name.startsWith("@/") ? name.slice(2) : name.startsWith(".") ? posix.join(posix.dirname(file), name) : null;
    const found = base === null ? undefined : ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((path) => files.has(path));
    return found ? [found] : [];
  });
}

describe("removing the engine", () => {
  it.each(["mcp/router.ts", "engine/chatSession.ts", "mission/launch.ts", "autonomy/dispatch.ts"])("is not reached from %s", (entry) => {
    const reached = new Set([entry]);
    for (const file of reached) for (const next of named(file)) reached.add(next);
    // It does follow them: else this would pass on nothing.
    expect(reached.size).toBeGreaterThan(50);
    expect([...reached].filter((file) => /removeEngine/.test(file))).toEqual([]);
  });

  it("has its commands named in one file only, and by no tool the Rust side serves", () => {
    expect([...files].filter((file) => /["'`](engine_remove_downloads|engine_running|engine_on_this_pc)["'`]/.test(textOf(file)))).toEqual(["ipc/removeEngine.ts"]);
    // Nothing of the Rust side calls the removal but the command and the uninstaller's program; `groups.rs` names it to refuse it to a browser.
    const rust = resolve(SRC, "../src-tauri/src");
    const naming = all(rust, /\.rs$/).filter((file) => /remove_downloads/.test(readFileSync(join(rust, file), "utf8")));
    expect(naming.sort()).toEqual(["agents/engine_remove.rs", "agents/engine_remove/tests.rs", "bin/dummyplane-engine-remove.rs", "chat_client/app_bridge/groups.rs", "commands/engine_remove.rs", "lib.rs"]);
  });
});
