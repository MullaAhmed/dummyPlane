/*
 * The engine's downloads are removed by the uninstaller's program alone: no button, no command and no tool leads to it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

const all = (root: string, kind: RegExp) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && kind.test(entry.name))
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).replace(/\\/g, "/"));

const naming = (root: string, kind: RegExp, words: RegExp) => all(root, kind).filter((file) => words.test(readFileSync(join(root, file), "utf8")));

it("is removed by the uninstaller's program alone", () => {
  const rust = resolve(__dirname, "../../src-tauri/src");
  expect(naming(rust, /\.rs$/, /remove_downloads/).sort()).toEqual(["agents/engine_remove.rs", "agents/engine_remove/tests.rs", "bin/dummyplane-engine-remove.rs"]);
  const page = naming(resolve(__dirname, ".."), /\.tsx?$/, /remove_downloads/);
  expect(page).toEqual(["engine/removeEngine.reach.test.ts"]);
});
