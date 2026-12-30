/**
 * Nothing of dummyPlane keeps an idle chat's Claude running: the engine stops it after 2 minutes of quiet when it can
 * resume it (t3 0.1.16, `ProviderSessionManager`), and the next message starts it again. So no code sends a chat
 * anything on a timer, nothing pins a chat but the person's own choice in a list, and no setting of the engine's idle
 * stop is changed. Managers and the Decider are chats like any other here: none is kept warm.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|stories)\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

const files = sources(ROOT).map((path) => ({ path: relative(ROOT, path).replace(/\\/g, "/"), text: readFileSync(path, "utf8") }));

/** What starts a turn of a chat: a message, a line, the engine's own command. */
const SENDS = /\bsendChat(Line)?\(|thread\.turn\.start/;

describe("an idle chat", () => {
  it("is sent nothing on a timer: no file that messages a chat runs one", () => {
    const senders = files.filter(({ text }) => SENDS.test(text));
    expect(senders.length).toBeGreaterThan(0);
    expect(senders.filter(({ text }) => /\bsetInterval\(/.test(text)).map(({ path }) => path)).toEqual([]);
  });

  it("is pinned only by the person, from a chat list", () => {
    // The command itself: the list of shortcuts names the page's key for it.
    expect(files.filter(({ text }) => /type: "thread\.pin\b/.test(text)).map(({ path }) => path)).toEqual(["engine/manage/change.ts"]);
  });

  it("is stopped by the engine as it decides: no setting of its idle stop is sent", () => {
    expect(files.filter(({ text }) => /idleTimeout|providerIdle|sessionIdle/i.test(text)).map(({ path }) => path)).toEqual([]);
  });
});
