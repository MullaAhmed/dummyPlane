#!/usr/bin/env node
// Builds this checkout into the test app, beside the released one, in one command:
//
//   node scripts/build-test-app.mjs
//
// The result is src-tauri/target/debug/dummyplane.exe, "dummyPlane TEST", with a data folder of its own
// (dev.dummyplane.engine-ui). Never `tauri build` alone for this: that gives the app the released one's name and its data.
// Close the test app first: Windows does not let a running program be written over, and its agents end with it.
//
// 1. the packages, frozen (bunx, else npx, with the pnpm CI pins: no pnpm on the PATH is needed);
// 2. the Chat view's client (t3/build.mjs): a build without it stops here, as the app would show its old Chat view;
// 3. types and interface;
// 4. the app, a debug build with its Rust optimized (src-tauri/test-app.toml), then checked: its pages, its client, its name.
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const PNPM = "10.12.1";
const option = (name, usual) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? usual : process.argv[at + 1];
};
// Another name and data folder for a trial of the same build, which must never open the test app's data.
const NAME = option("--name", "dummyPlane TEST");
const IDENTIFIER = option("--identifier", "dev.dummyplane.engine-ui");
const RELEASED = "dev.dummyplane.app";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const target = path.resolve(process.env.CARGO_TARGET_DIR ?? path.join(root, "src-tauri", "target"));
const exe = path.join(target, "debug", win ? "dummyplane.exe" : "dummyplane");
const profile = path.join(root, "src-tauri", "test-app.toml");
const client = path.join(root, "src-tauri", "chat-client", "index.html");

const stop = (words) => {
  console.error(`\nSTOPPED: ${words}`);
  process.exit(1);
};
const step = (what, run) => {
  console.log(`\n== ${what}`);
  const begun = Date.now();
  try {
    run();
  } catch (error) {
    stop(`${what} failed (${error instanceof Error ? error.message.split("\n")[0] : error}). The lines above say why.`);
  }
  console.log(`== ${what}: ${Math.round((Date.now() - begun) / 1000)} s`);
};
const node = (args, env = {}) => execFileSync(process.execPath, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });

/** A running program cannot be opened for writing on Windows. */
if (fs.existsSync(exe)) {
  try {
    fs.closeSync(fs.openSync(exe, "r+"));
  } catch {
    stop(`${exe} is running. Close ${NAME} (its agents end with it), then run this again.`);
  }
}

step("Packages", () => {
  const args = [`pnpm@${PNPM}`, "install", "--frozen-lockfile"];
  const has = (cmd) => spawnSync(cmd, ["--version"], { shell: win, stdio: "ignore", windowsHide: true }).status === 0;
  const [cmd, argv] = has("bunx") ? ["bunx", args] : ["npx", ["--yes", ...args]];
  execFileSync(cmd, argv, { cwd: root, stdio: "inherit", shell: win });
});
step("The Chat view's client", () => {
  // Without CI's leave to go on: here a client that cannot be built stops the build.
  const { CI: _, ...env } = process.env;
  execFileSync(process.execPath, ["t3/build.mjs"], { cwd: root, stdio: "inherit", env });
  if (!fs.existsSync(client)) throw new Error(`no ${client}`);
});
step("Interface", () => {
  node(["node_modules/typescript/bin/tsc", "--noEmit", "-p", "."]);
  node(["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"], { VITE_APP_NAME: NAME });
});
step("App", () => {
  const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8"));
  const merged = {
    productName: NAME,
    identifier: IDENTIFIER,
    // Built above, each step on its own.
    build: { beforeBuildCommand: "" },
    app: { windows: conf.app.windows.map((window) => ({ ...window, title: NAME })) },
    bundle: { createUpdaterArtifacts: false },
    // It never offers a release over itself.
    plugins: { updater: { endpoints: [] } },
  };
  node(["node_modules/@tauri-apps/cli/tauri.js", "build", "--debug", "--no-bundle", "--config", JSON.stringify(merged), "--", "--config", profile], { CARGO_TARGET_DIR: target });
});
step("Check", () => {
  const bytes = fs.readFileSync(exe);
  for (const part of ["/index.html", "/widget.html", IDENTIFIER, NAME]) if (!bytes.includes(part)) throw new Error(`the app does not hold ${part}`);
  if (bytes.includes(RELEASED)) throw new Error("the app bears the released one's identity");
  if (win) {
    // A debug build opens a console beside its window: marked as a window program, as a release is.
    const pe = bytes.readUInt32LE(0x3c);
    const subsystem = pe + 24 + 68;
    if (bytes.toString("latin1", pe, pe + 4) !== "PE\0\0") throw new Error("not a program");
    if (bytes.readUInt16LE(subsystem) === 3) {
      const file = fs.openSync(exe, "r+");
      fs.writeSync(file, Buffer.from([2, 0]), 0, 2, subsystem);
      fs.closeSync(file);
    }
  }
});
console.log(`\nREADY: ${exe}\nStart it with a double click. Its Chat view's client is in ${path.dirname(client)}: leave this folder where it is.`);
