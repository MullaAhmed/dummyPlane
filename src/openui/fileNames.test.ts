import { describe, expect, it } from "vitest";
import { fileInCode, fileOfLink } from "./fileNames";

const HOME = "C:/code/shop";

describe("the file a link of an agent's text leads to", () => {
  it.each([
    ["src/auth/guard.ts", { path: "src/auth/guard.ts" }],
    ["./src/../README.md", { path: "README.md" }],
    ["src\\auth\\guard.ts", { path: "src/auth/guard.ts" }],
    ["my%20notes.md", { path: "my notes.md" }],
    ["src/a.ts:12", { path: "src/a.ts", line: 12 }],
    ["src/a.ts:12:3", { path: "src/a.ts", line: 12 }],
    ["src/a.ts#L7-L9", { path: "src/a.ts", line: 7 }],
    ["docs/a.md#install", { path: "docs/a.md" }],
    ["c:\\Code\\shop\\src\\a.ts", { path: "src/a.ts" }],
    [".gitignore", { path: ".gitignore" }],
    ["Makefile", { path: "Makefile" }],
  ])("%s", (name, file) => expect(fileOfLink(name, HOME)).toEqual(file));

  it.each([
    "../secret.txt",
    "src/../../secret.txt",
    "%2e%2e/secret.txt",
    "C:/code/shop-other/a.ts",
    "C:/code/shop/../other/a.ts",
    "D:/a.ts",
    "/etc/passwd.txt",
    "\\\\host\\share\\a.ts",
    "//host/share/a.ts",
    "file:///C:/code/shop/a.ts",
    "javascript:alert(1)",
    "vscode://file/a.ts",
    "a.txt:hidden",
    "a\u0000.ts",
    "#install",
    "",
    "src/",
    "src/auth",
  ])("%s is none", (name) => expect(fileOfLink(name, HOME)).toBeNull());

  it("is none without a folder to be in", () => expect(fileOfLink("a.ts", "")).toBeNull());

  it("tells the case of names apart where the folder's paths do", () => {
    expect(fileOfLink("/home/me/Shop/a.ts", "/home/me/shop")).toBeNull();
    expect(fileOfLink("/home/me/shop/a.ts", "/home/me/shop")).toEqual({ path: "a.ts" });
  });
});

describe("the file code names", () => {
  it.each(["src/auth/guard.ts", "guard.ts:7", "./a.ts", "C:\\code\\shop\\a.ts"])("%s", (code) => expect(fileInCode(code, HOME)).not.toBeNull());
  it.each(["npm test", "guard.ts", "a/b", "I/W217:220", "example.com/a.html", "src/**/*.ts", "a.b()", "lib/v1.2.3", "../up.ts", "https://x.dev/a.ts", "localhost:3000"])("%s is none", (code) => expect(fileInCode(code, HOME)).toBeNull());
});
