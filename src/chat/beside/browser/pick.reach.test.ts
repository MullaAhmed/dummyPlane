import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// It reads the whole source tree: slow under the load of the full suite.
vi.setConfig({ testTimeout: 90_000 });

/*
 * A pick begins at the person's press on the browser's own button and nowhere else: one module asks the host for it, one
 * component holds that module, and neither the chat page, a paired browser nor an agent's tool has a word for it.
 */
const ROOT = resolve(__dirname, "../../../..");
const under = (folder: string, kind: RegExp) =>
  readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && kind.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name) && !/[\\/](\.cache|target|node_modules)[\\/]/.test(entry.parentPath))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)).replace(/\\/g, "/"));
const naming = (folder: string, kind: RegExp, words: RegExp) => under(folder, kind).filter((file) => words.test(readFileSync(join(ROOT, file), "utf8"))).sort();

describe("a pick", () => {
  it("is asked for by one module, held by the browser's own component", () => {
    expect(naming("src", /\.tsx?$/, /\bnativePick(Cancel)?\b/)).toEqual(["src/chat/beside/browser/picking.ts", "src/ipc/nativeBrowser.ts"]);
    expect(naming("src", /\.tsx?$/, /browser_native_pick/)).toEqual(["src/ipc/nativeBrowser.ts"]);
    expect(naming("src", /\.tsx?$/, /\busePicking\b/)).toEqual(["src/chat/beside/browser/ChatBrowser.tsx", "src/chat/beside/browser/picking.ts"]);
  });

  it("has no word in the chat page's side, and is closed to a paired browser", () => {
    expect(naming("t3", /\.(ts|tsx)$/, /browser_native|nativePick/)).toEqual([]);
    const groups = readFileSync(join(ROOT, "src-tauri/src/chat_client/app_bridge/groups.rs"), "utf8");
    const desktop = /const DESKTOP: &\[&str\] = &\[([\s\S]*?)\n\];/.exec(groups.replace(/\r\n/g, "\n"))![1]!;
    for (const command of ['"browser_native_pick"', '"browser_native_pick_cancel"']) expect(desktop).toContain(command);
  });
});
