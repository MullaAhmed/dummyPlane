import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "..");

/** Whether the names of an import are all types (`{ type A, type B as C }`), which loads nothing. */
function onlyTypes(names: string): boolean {
  const text = names.trim();
  if (!text.startsWith("{") || !text.endsWith("}")) return false;
  const each = text.slice(1, -1).split(",").map((name) => name.trim()).filter(Boolean);
  return each.length > 0 && each.every((name) => /^type\s+\w+(?:\s+as\s+\w+)?$/.test(name));
}

/** What a file imports as it loads: neither a type alone nor what `import()` fetches later. */
function importsOf(text: string): string[] {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const found = [...code.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:([\w*{}\s,$]+?)\s+from\s+)?["']([^"']+)["']/gm)];
  return found.filter(([, names]) => !names || !onlyTypes(names)).map(([, , from]) => from);
}

function fileOf(from: string, importer: string): string | null {
  const base = from.startsWith("@/") ? join(SRC, from.slice(2)) : from.startsWith(".") ? resolve(dirname(importer), from) : null;
  if (!base) return null;
  return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((path) => /\.tsx?$/.test(path) && existsSync(path) && statSync(path).isFile()) ?? null;
}

/** Every file and package the page loads before it draws anything, each with the way there. */
function loadedAtStart(entry: string) {
  const ways = new Map<string, string[]>([[entry, [entry]]]);
  const packages = new Map<string, string[]>();
  for (const [file, way] of ways) {
    for (const from of importsOf(readFileSync(file, "utf8"))) {
      const next = fileOf(from, file);
      if (next && !ways.has(next)) ways.set(next, [...way, next]);
      else if (!next && !from.startsWith(".") && !from.startsWith("@/") && !packages.has(from)) packages.set(from, way);
    }
  }
  return { files: ways, packages };
}

// The editor (0.7 MB), the outputs' kit (1.9 MB) and Mermaid (2 MB) come when they are first shown: one import written the
// plain way would put them back before the first paint of every start.
it("starts without the editor, the outputs' kit or Mermaid", () => {
  const { files, packages } = loadedAtStart(join(SRC, "main.tsx"));
  // The walk went through the app, not past it.
  expect(files.size).toBeGreaterThan(500);
  expect([...packages.keys()]).toContain("@excalidraw/excalidraw");
  const late = [...packages].filter(([name]) => /^(?:@codemirror\/|@lezer\/|@openuidev\/react-ui|@excalidraw\/mermaid|mermaid|katex)/.test(name));
  expect(late.map(([name, way]) => `${name} by ${way.map((path) => relative(SRC, path).replaceAll("\\", "/")).join(" > ")}`)).toEqual([]);
});
