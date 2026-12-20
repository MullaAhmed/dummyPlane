// The uninstall hook run by NSIS itself, as an update runs it and as an uninstall does, on a copy of the folders under an
// identity made for this run alone: never the app's, nor a test copy's. Neither the app's uninstaller nor its installer
// is run. Skipped where NSIS (fetched by the first installer build) or the built program is not.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LOCAL = process.env.LOCALAPPDATA ?? "";
const ROAMING = process.env.APPDATA ?? "";
const MAKENSIS = path.join(LOCAL, "tauri", "NSIS", "makensis.exe");
const PROGRAM = ["release", "debug"]
  .map((kind) => path.join(ROOT, "src-tauri", "target", kind, "dummyplane-engine-remove.exe"))
  .filter((file) => fs.existsSync(file))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];

const identity = `dev.dummyplane.update-test-${Date.now()}-${process.pid}`;
const folders = [path.join(LOCAL, identity), path.join(ROAMING, identity)];
const [local, data] = folders;
/** What the person has after a while, by what it is. */
const KEPT_BY_AN_UNINSTALL = {
  chats: path.join(data, "engine", "home", "userdata", "statev2.sqlite"),
  settings: path.join(data, "engine", "home", "userdata", "settings.json"),
  "sign-ins": path.join(data, "engine", "home", "userdata", "server-browser", "profiles", "default", "Cookies"),
  boards: path.join(data, "dummyplane.db"),
};
const DOWNLOADED = {
  engine: path.join(local, "engine-programs", "0.1.16-44af39d6", "t3.exe"),
  browser: path.join(data, "engine", "home", "tools", "chrome-headless-shell", "win64", "158.0.8127.88", "chrome-headless-shell.exe"),
};
const ALL = { ...DOWNLOADED, ...KEPT_BY_AN_UNINSTALL };

/** Takes away what these folders hold, one file and one empty folder at a time: never a link's target. */
function clear(folder) {
  if (!fs.existsSync(folder)) return;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) clear(at);
    else fs.unlinkSync(at);
  }
  fs.rmdirSync(folder);
}

describe.skipIf(process.platform !== "win32" || !fs.existsSync(MAKENSIS) || !PROGRAM)("the uninstall hook, run by NSIS", () => {
  let work;
  let hook;

  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), "dp-hook-"));
    fs.mkdirSync(path.join(work, "inst"));
    fs.copyFileSync(PROGRAM, path.join(work, "inst", "dummyplane-engine-remove.exe"));
    hook = path.join(work, "hook.exe");
    // The two macros as the app's uninstaller inserts them, told of an update as Tauri's template is.
    const script = [
      "Unicode true",
      "!include LogicLib.nsh",
      "!include FileFunc.nsh",
      "Var UpdateMode",
      `!define BUNDLEID "${identity}"`,
      `!include "${path.join(ROOT, "src-tauri", "nsis", "hooks.nsh")}"`,
      'Name "hook"',
      `OutFile "${hook}"`,
      "RequestExecutionLevel user",
      "SilentInstall silent",
      `InstallDir "${path.join(work, "inst")}"`,
      "Section",
      '  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode',
      "  ${IfNot} ${Errors}",
      "    StrCpy $UpdateMode 1",
      "  ${EndIf}",
      "  !insertmacro NSIS_HOOK_PREUNINSTALL",
      "  !insertmacro NSIS_HOOK_POSTUNINSTALL",
      "SectionEnd",
      "",
    ].join("\r\n");
    fs.writeFileSync(path.join(work, "hook.nsi"), script);
    execFileSync(MAKENSIS, ["/V2", path.join(work, "hook.nsi")], { stdio: "pipe" });
  }, 60_000);

  beforeEach(() => {
    for (const [what, file] of Object.entries(ALL)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, what);
    }
  });

  afterAll(() => {
    folders.forEach(clear);
    if (work) clear(work);
  });

  /** As Windows runs it: the program refuses a shell of Claude Code or of a chat, which these cases may run in. */
  const run = (...args) => {
    const env = { ...process.env };
    delete env.CLAUDECODE;
    delete env.T3CODE_THREAD_ID;
    execFileSync(hook, args, { env, stdio: "pipe", timeout: 30_000 });
  };
  const state = () => Object.fromEntries(Object.entries(ALL).map(([what, file]) => [what, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "gone"]));

  it("leaves the engine, its browser, the chats, the boards and the settings as they are on an update", () => {
    run("/UPDATE");
    expect(state()).toEqual(Object.fromEntries(Object.keys(ALL).map((what) => [what, what])));
  });

  // Else the case above would pass on a hook that does nothing at all.
  it("takes the engine and its browser at an uninstall, and nothing of the person's", () => {
    run();
    expect(state()).toEqual({ engine: "gone", browser: "gone", chats: "chats", settings: "settings", "sign-ins": "sign-ins", boards: "boards" });
  });
});
