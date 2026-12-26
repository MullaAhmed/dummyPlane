/** The acts there are, the same in Rust's closed list and in the window's: one that is in either alone would never be done, or never be checked. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(__dirname, "../../..", path), "utf8");

it("are the same for Rust and for the window, and none is what only the PC may do", () => {
  const rust = read("src-tauri/src/chat_client/app_bridge/acts.rs");
  const body = rust.slice(rust.indexOf("pub enum Act {"), rust.indexOf("\n}", rust.indexOf("pub enum Act {")));
  const listed = [...body.matchAll(/^ {4}([A-Z]\w*) \{/gm)].map(([, name]) => name[0].toLowerCase() + name.slice(1));
  const done = [...read("src/leader/acts/all.ts").matchAll(/case "(\w+)"/g)].map(([, name]) => name);
  // `became` asks what became of the others, and is answered before any is run.
  expect(listed.sort()).toEqual(["became", ...done].sort());
  // Full auto, the Library's approvals, a worktree's setup, accounts, pairing, installs and worktrees have no act.
  expect(done.sort()).toEqual(["approve", "close", "goAhead", "land", "launch", "message", "pause", "reply", "restart", "resume", "setting", "stop"]);
});
