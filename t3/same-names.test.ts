// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { sameNames } from "./same-names.mjs";

let dir = "";
const put = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const found = () => sameNames(path.join(dir, "app"), path.join(dir, "page"));
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "dp-same-names-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("tells a name both bundles have with other content, and no other", () => {
  put("app/index.html", "the app");
  put("page/index.html", "the page");
  put("app/assets/font-1.woff2", "font");
  put("page/assets/font-1.woff2", "font");
  put("app/assets/only-app.css", "a");
  put("page/assets/only-page.css", "b");
  expect(found()).toEqual([]);
  put("app/assets/View-1.css", ".a{}");
  put("page/assets/View-1.css", "@layer x{.a{}}");
  expect(found()).toEqual(["assets/View-1.css"]);
});

it("has nothing to say while one of them is not built", () => {
  put("app/assets/View-1.css", ".a{}");
  expect(found()).toEqual([]);
});
