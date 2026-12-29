import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAst } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { ownLinks } from "./links.mjs";
import { chatMessages } from "@/chat/messages";
import { OPTION_NAMES, rewritePhrases, rewriteTranslation, sayAsCard, t3WordsIn } from "./words.mjs";

const check = (folder: string) => {
  try {
    execFileSync(process.execPath, ["t3/brand-check.mjs", folder], { stdio: "pipe" });
    return "clean";
  } catch (error) {
    return String((error as { stderr?: Buffer }).stderr ?? error);
  }
};

describe("the Chat view's client shows no T3 brand", () => {
  const folder = mkdtempSync(join(tmpdir(), "dp-brand-"));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it("finds T3's names in a bundle, never in the licence notices", () => {
    writeFileSync(join(folder, "app.js"), 'const a = "dummyPlane";');
    writeFileSync(join(folder, "third-party-licenses.json"), '{"notice":"Copyright (c) 2026 T3 Tools Inc."}');
    expect(check(folder)).toBe("clean");
    writeFileSync(join(folder, "app.js"), 'const a = "Open in T3 Code";');
    expect(check(folder)).toContain("T3 Code");
    writeFileSync(join(folder, "app.js"), 'const a = "Sign in to T3 Connect";');
    expect(check(folder)).toContain("T3 Connect");
  });

  it("finds the bare name in text, never a minified name nor the workflow scripts' toolkit", () => {
    for (const said of ['"Creating T3 threads"', '"Sent to T3."', "children:`T3`", '"Server-T3-Fehler im T3-Server"', '"在 T3 中"', '"?name=T3%20x"', '"servidor de T3 y"', '"équipe T3 ?"', '"zespołowi T3, jeśli"']) {
      expect(t3WordsIn(said).length, said).toBeGreaterThan(0);
    }
    for (const code of ["var T3=1,a=T3(2);", "{T3:()=>E3}", "const { agent } = T3;", "n=T3-r", "export{ab as c1,T3 as edc3,d as e}", "String.raw`\\[!T3-INSIGHT-`", '"https://t3.codes/schema/t3.json"']) expect(t3WordsIn(code), code).toEqual([]);
  });

  it("rewrites the phrases of the client, and what a translation still says", () => {
    const found = new Set<string>();
    expect(rewritePhrases('"Waiting for a T3 thread","Use T3 desktop"', found)).toBe('"Waiting for a thread","Use the desktop app"');
    expect([...found]).toEqual(["a T3 thread", "T3 desktop"]);
    expect(rewriteTranslation('a=T3(b),c="der T3-Server";export{x as y,T3 as z}')).toBe('a=T3(b),c="der dummyPlane-Server";export{x as y,T3 as z}');
  });

  const card = (code: string) => sayAsCard(code, parseAst);

  it("calls a chat a chat, and leaves the names in the code alone", () => {
    expect(card('a("New thread");b("Threads");c(["Thread ",["id"]]);d(`this thread’s ${n} threads. Threads: two`)')).toBe('a("New chat");b("Chats");c(["Chat ",["id"]]);d(`this chat’s ${n} chats. Chats: two`)');
    expect(card('x("Search chat threads...","Failed: thread gone")')).toBe('x("Search chats","Failed: chat gone")');
    for (const code of ['const thread = { kind: "thread", threads: 1 };', 'go("thread.settle", `thread:${id}`, "thread.", "/settings/threads", "group/thread")', "/Exception in thread /.test(x)", "for (const one of threads ) use(thread , one)"]) expect(card(code), code).toBe(code);
  });

  it("says the card's words for the same things", () => {
    const { approval, queue } = chatMessages;
    expect(card('x("Command approval", "File change approval", "App permission approval", `Steer message`)')).toBe(`x("${approval.command}", "${approval.fileChange}", "${approval.other}", \`${queue.steer}\`)`);
  });

  it("names an option with no dots after it, and a search box's hint, and leaves work under way as it is", () => {
    expect(card('m("Rename…");m("Files…");m("New thread in...");p("Search models...");p(`Search files…`);p("Search...")')).toBe('m("Rename");m("Attach files");m("New chat in a project");p("Search models");p(`Search files`);p("Search")');
    for (const code of ['m("Loading…","Searching files...","Stopping...")', "m(`Search ${name}...`)", 'm("…","Custom…")', "f(...a)"]) expect(card(code), code).toBe(code);
    for (const name of OPTION_NAMES.values()) expect(name).not.toMatch(/…|\.\.\./);
  });

  it("finds a link to T3's sites or its repository, not the schema's name nor a pattern that only reads one", () => {
    for (const link of ["https://app.t3.codes/new?prompt=hi", "https://nightly.app.t3.codes", "https://t3.codes/docs", "https://t3.chat/x", "https://github.com/pingdotgg/t3code/blob/main/README.md"]) {
      writeFileSync(join(folder, "app.js"), `const a = "${link}";`);
      expect(check(folder), link).toContain("a T3 link");
    }
    writeFileSync(join(folder, "app.js"), String.raw`const a = "https://t3.codes/schema/t3.json", b = /^https:\/\/app\.t3\.codes\//;`);
    expect(check(folder)).toBe("clean");
  });

  it("the build writes T3's hosted app as dummyPlane's own address", () => {
    expect(ownLinks("const a=`https://app.t3.codes`;")).toBe("const a=`dummyplane://open`;");
    expect(new URL("/threads/env/thread", "dummyplane://open").toString()).toBe("dummyplane://open/threads/env/thread");
    // An address nobody looked at stays, for the scan to fail on.
    expect(ownLinks("https://t3.codes/new-page")).toBe("https://t3.codes/new-page");
  });

  it.skipIf(!existsSync("src-tauri/chat-client/index.html"))("passes on the built client", () => {
    expect(check("src-tauri/chat-client")).toBe("clean");
  }, 30_000);
});
