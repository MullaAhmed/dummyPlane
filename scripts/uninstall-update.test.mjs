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

/** Takes away what these folders hold, one file, link and empty folder at a time: never a link's target. */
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
    const setup = path.join(work, "setup.exe");
    hook = path.join(work, "inst", "uninstall.exe");
    // An uninstaller of this case's own, never the app's: its one section inserts the two macros as Tauri's template does,
    // with that template's deletion of the data folders between them when the box is ticked (installer.nsi, tauri-cli
    // 2.12.4), told of an update as it is told.
    const script = [
      "Unicode true",
      "!include LogicLib.nsh",
      "!include FileFunc.nsh",
      "Var UpdateMode",
      "Var DeleteAppDataCheckboxState",
      `!define BUNDLEID "${identity}"`,
      `!include "${path.join(ROOT, "src-tauri", "nsis", "hooks.nsh")}"`,
      'Name "hook"',
      `OutFile "${setup}"`,
      "RequestExecutionLevel user",
      "SilentInstall silent",
      "SilentUnInstall silent",
      `InstallDir "${path.join(work, "inst")}"`,
      "Section",
      "  SetOutPath $INSTDIR",
      '  WriteUninstaller "$INSTDIR\\uninstall.exe"',
      "SectionEnd",
      "Section Uninstall",
      '  ${GetOptions} $CMDLINE "/UPDATE" $0',
      "  ${IfNot} ${Errors}",
      "    StrCpy $UpdateMode 1",
      "  ${EndIf}",
      "  ClearErrors",
      '  ${GetOptions} $CMDLINE "/BOX" $0',
      "  ${IfNot} ${Errors}",
      "    StrCpy $DeleteAppDataCheckboxState 1",
      "  ${EndIf}",
      "  !insertmacro NSIS_HOOK_PREUNINSTALL",
      "  ${If} $DeleteAppDataCheckboxState = 1",
      "  ${AndIf} $UpdateMode <> 1",
      "    SetShellVarContext current",
      `    RmDir /r "$APPDATA\\\${BUNDLEID}"`,
      `    RmDir /r "$LOCALAPPDATA\\\${BUNDLEID}"`,
      "  ${EndIf}",
      "  !insertmacro NSIS_HOOK_POSTUNINSTALL",
      "SectionEnd",
      "",
    ].join("\r\n");
    fs.writeFileSync(path.join(work, "hook.nsi"), script);
    execFileSync(MAKENSIS, ["/V2", path.join(work, "hook.nsi")], { stdio: "pipe" });
    execFileSync(setup, ["/S"], { stdio: "pipe", timeout: 30_000 });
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
    // `_?=` keeps it where it is, and waited for. It comes last.
    execFileSync(hook, ["/S", ...args, `_?=${path.join(work, "inst")}`], { env, stdio: "pipe", timeout: 30_000, windowsVerbatimArguments: true });
  };
  const state = () => Object.fromEntries(Object.entries(ALL).map(([what, file]) => [what, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "gone"]));

  it("leaves the engine, its browser, the chats, the boards and the settings as they are on an update", () => {
    run("/UPDATE");
    expect(state()).toEqual(Object.fromEntries(Object.keys(ALL).map((what) => [what, what])));
  });

  // The box deletes the app's two folders whole. A link in them (pnpm makes such in a worktree) may lead anywhere.
  it("leaves the person's .claude folder alone when the box is ticked, links into it and all", () => {
    const claude = path.join(work, "person", ".claude");
    fs.mkdirSync(path.join(claude, "projects"), { recursive: true });
    fs.writeFileSync(path.join(claude, ".credentials.json"), "login");
    fs.writeFileSync(path.join(claude, "projects", "one.jsonl"), "a chat");
    const links = [path.join(data, "linked"), path.join(data, "engine", "home", "worktrees", "w", "node_modules", "linked")];
    for (const link of links) {
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(claude, link, "junction");
    }
    run("/BOX");
    // The two folders went, so the box ran.
    expect(folders.filter((folder) => fs.existsSync(folder))).toEqual([]);
    expect(fs.readFileSync(path.join(claude, ".credentials.json"), "utf8")).toBe("login");
    expect(fs.readFileSync(path.join(claude, "projects", "one.jsonl"), "utf8")).toBe("a chat");
  });

  // The person may have moved a data folder elsewhere and left a link in its place.
  it("takes away a data folder that is itself a link when the box is ticked, and empties nothing it leads to", () => {
    const moved = folders.map((folder, index) => path.join(work, "moved", String(index)));
    fs.mkdirSync(path.join(work, "moved"), { recursive: true });
    folders.forEach((folder, index) => {
      fs.renameSync(folder, moved[index]);
      fs.symlinkSync(moved[index], folder, "junction");
    });
    run("/BOX");
    expect(folders.filter((folder) => fs.existsSync(folder))).toEqual([]);
    // Each file where the folder was moved to, as it was.
    for (const [what, file] of Object.entries(ALL)) {
      const index = folders.findIndex((folder) => file.startsWith(folder + path.sep));
      expect(fs.readFileSync(path.join(moved[index], path.relative(folders[index], file)), "utf8")).toBe(what);
    }
  });

  // A link that stays (held open, or no right to it) would be followed by that deletion: then nothing of the person's
  // goes. The downloads still do, by their own removal, which follows none.
  it("keeps the data when a link cannot be removed, and empties nothing it leads to", () => {
    const claude = path.join(work, "held", ".claude");
    fs.mkdirSync(claude, { recursive: true });
    fs.writeFileSync(path.join(claude, ".credentials.json"), "login");
    const link = path.join(data, "held");
    fs.symlinkSync(claude, link, "junction");
    const icacls = (...args) => execFileSync("icacls", args, { stdio: "pipe" });
    // With its machine: a bare name can be taken for a machine's.
    const user = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
    // No right to delete it: not by the link's own leave, nor by its folder's.
    icacls(link, "/L", "/deny", `${user}:(D)`);
    icacls(data, "/deny", `${user}:(DC)`);
    try {
      run("/BOX");
      expect(fs.readFileSync(path.join(claude, ".credentials.json"), "utf8")).toBe("login");
      expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
      expect(state()).toEqual({ engine: "gone", browser: "gone", chats: "chats", settings: "settings", "sign-ins": "sign-ins", boards: "boards" });
    } finally {
      if (fs.existsSync(data)) icacls(data, "/remove:d", user);
      if (fs.existsSync(data) && fs.readdirSync(data).includes("held")) icacls(link, "/L", "/remove:d", user);
    }
  });

  // Else the case above would pass on a hook that does nothing at all.
  it("takes the engine and its browser at an uninstall, and nothing of the person's", () => {
    run();
    expect(state()).toEqual({ engine: "gone", browser: "gone", chats: "chats", settings: "settings", "sign-ins": "sign-ins", boards: "boards" });
  });
});
