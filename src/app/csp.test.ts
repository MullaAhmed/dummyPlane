import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...values]) => [name, values]),
  );
}

it("loads nothing from the network and runs no injected script", () => {
  expect(typeof config.app.security.csp).toBe("string");
  const csp = directives(config.app.security.csp);
  expect(csp["default-src"]).toEqual(["'self'"]);
  expect(csp["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  // The Chat view's client alone: served by the app's own proxy on loopback (src-tauri/src/chat_client).
  // The Chat view's page has a name of its own (`dp-<random>.localhost`): its cookie never goes to 127.0.0.1.
  expect(csp["frame-src"]).toEqual(["http://*.localhost:*"]);
  expect(csp["object-src"]).toEqual(["'none'"]);
  const remote = Object.values(csp)
    .flat()
    // The loopback ports the engine listens on are not the network: it runs on this machine.
    // `*.localhost` is loopback too (the Chat view's page).
    .filter((source) => /^(https?|wss?):/.test(source) && source !== "http://ipc.localhost" && source !== "http://*.localhost:*" && !/^(http|ws):\/\/127\.0\.0\.1:\*$/.test(source));
  expect(remote).toEqual([]);
  expect(csp["connect-src"]).toEqual(expect.arrayContaining(["http://127.0.0.1:*", "ws://127.0.0.1:*"]));
});

it("keeps index.html free of inline scripts, which the policy would block", () => {
  const html = readFileSync("index.html", "utf8");
  expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
});
