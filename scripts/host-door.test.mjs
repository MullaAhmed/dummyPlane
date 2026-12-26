import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// One door to Tauri (docs/design/web-whole-app.md): the interface also has to run where there is none, so only src/host/
// imports it. Tests and stories mock it by name and are left alone.

const SRC = fileURLToPath(new URL("../src", import.meta.url));
/** `from "…"`, `import "…"`, `import("…")` and `require("…")`; prose naming a package is none of these. */
const IMPORTS = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']@tauri-apps\//;

it("lets only src/host/ import @tauri-apps", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .map((file) => relative(SRC, join(SRC, file)).replaceAll("\\", "/"))
    .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && !/\.(test|stories)\./.test(file));
  const importers = files.filter((file) => IMPORTS.test(readFileSync(join(SRC, file), "utf8")));
  // Proof the search sees an import at all.
  expect(importers).toContain("host/tauri.ts");
  expect(importers.filter((file) => !file.startsWith("host/"))).toEqual([]);
});
