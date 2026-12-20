import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const engine = JSON.parse(read("src-tauri/engine.json"));
const release = read(".github/workflows/release.yml");

// The app downloads its engine once (src-tauri/src/agents/engine_fetch.rs): the installer does not carry it.
describe("the engine the app fetches", () => {
  it("is one pinned version, with a checksum for each platform a release builds", () => {
    const platforms = [...release.matchAll(/^ {10}- name: (\w+)\r?$/gm)].map((match) => match[1]);
    expect(platforms).toEqual(["windows", "macos"]);
    expect(Object.keys(engine.builds)).toEqual(platforms);
    expect(engine.from).toMatch(new RegExp(`^https://github\\.com/[\\w.-]+/[\\w.-]+/releases/download/[\\w.-]*v${engine.version}/$`));
    for (const build of Object.values(engine.builds)) {
      expect(build.archive).toContain(`-${engine.version}-`);
      expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(build.size).toBeGreaterThan(1_000_000);
    }
  });

  // Nobody hosts or uploads a copy: it comes from its makers' own release, never with the installer.
  it("comes from its makers alone, never in the installer", () => {
    expect(engine.from).toMatch(/^https:\/\/github\.com\/pingdotgg\/t3code\//);
    for (const path of ["src-tauri/tauri.conf.json", "src-tauri/tauri.macos.conf.json"]) {
      const { bundle } = JSON.parse(read(path));
      expect(bundle.resources, path).toBeUndefined();
      expect(bundle.externalBin, path).toBeUndefined();
    }
  });

  // Tauri bundles every program of the crate beside the app: seen in the NSIS script of a build, and read in the Mac
  // bundler's source (`copy_binaries_to_bundle`, tauri-cli 2.12.4), where each is signed too. Not tried on a Mac.
  it("has its tool bridge beside the app: a program of the app's own crate", () => {
    expect(read("src-tauri/src/bin/dummyplane-mcp-bridge.rs")).toContain("fn main()");
    expect(read("src-tauri/Cargo.toml")).not.toMatch(/^autobins\s*=\s*false/m);
  });
});

// The app's updater reads the "latest" release. Should the engine ever be put on a release of this repository, that one
// must never be it: an update would then offer a release with no installer in it.
describe("a release that would hold the engine", () => {
  it("can never be the latest one: the app's own is named latest as it goes out, and is the only one that is", () => {
    const { endpoints } = JSON.parse(read("src-tauri/tauri.conf.json")).plugins.updater;
    expect(endpoints).toEqual(["https://github.com/MullaAhmed/dummyPlane/releases/latest/download/latest.json"]);
    const published = [...release.matchAll(/gh release edit .*/g)].map((match) => match[0].trim());
    expect(published).toEqual(['gh release edit "$TAG" --draft=false --latest', 'gh release edit "$TAG" --draft=false']);
  });

  it("does not move the app's own version: only v* tags are read for it", () => {
    const decide = read("scripts/release-decide.mjs");
    expect(decide).toContain('"--match", "v*"');
    expect(decide).toContain('git("tag", "--list", "v*")');
  });
});

// An uninstall takes what the engine downloaded and nothing of the person's (src-tauri/src/agents/engine_remove.rs,
// where the removal itself is tried on folders).
describe("an uninstall", () => {
  const hooks = read("src-tauri/nsis/hooks.nsh").replace(/\r/g, "").replace(/^;.*$/gm, "");
  const { bundle } = JSON.parse(read("src-tauri/tauri.conf.json"));

  it("runs the engine's removal once the app is gone, never on an update, and deletes nothing by itself", () => {
    expect(bundle.windows.nsis.installerHooks).toBe("nsis/hooks.nsh");
    const macros = [...hooks.matchAll(/!macro (\w+)\n([\s\S]*?)!macroend/g)];
    expect(macros.map(([, name]) => name)).toEqual(["NSIS_HOOK_PREUNINSTALL", "NSIS_HOOK_POSTUNINSTALL"]);
    for (const [, name, body] of macros) expect(body.trim(), name).toMatch(/^\$\{If\} \$UpdateMode <> 1\n[\s\S]*\$\{EndIf\}$/);
    // Both, and no other way in: an update takes nothing.
    expect(hooks.match(/\$\{If\} \$UpdateMode <> 1/g)).toHaveLength(2);
    for (const [, name, body] of macros) expect(body, name).not.toMatch(/\$\{(Else|ElseIf|Unless)\}/);
    expect(hooks).toContain('nsExec::Exec \'"$PLUGINSDIR\\dummyplane-engine-remove.exe" "${BUNDLEID}" "$LOCALAPPDATA\\${BUNDLEID}" "$APPDATA\\${BUNDLEID}"\'');
    // It deletes nothing by itself: a link alone goes, ahead of the box's own deletion, which would follow it.
    for (const [, name, body] of macros) expect(body, name).not.toMatch(/\b(RMDir|Delete)\b/i);
    expect(hooks).not.toMatch(/(RMDir|Delete)\s+\//i);
    expect(read("src-tauri/Cargo.toml")).toContain('name = "dummyplane-engine-remove"');
  });

  it("unticks the box itself where a link stays, and says that the data is kept and where", () => {
    expect(hooks).toMatch(/\$\{If\} \$DpLinksLeft > 0\n\s+StrCpy \$DeleteAppDataCheckboxState 0\n\s+MessageBox [^\n]*were not deleted: they are still in \$APPDATA\\\$\{BUNDLEID\}[^\n]*" \/SD IDOK\n/);
  });

  it("says on its page what stays, the browser's sign-ins among it", () => {
    expect(hooks).toContain(`!define MUI_UNCONFIRMPAGE_TEXT_TOP "Your chats, boards, settings and the sign-ins of dummyPlane's own browser stay on this PC, unless you tick the box below."`);
  });

  it("has a box that says what it deletes, in Tauri's own words but for that", () => {
    expect(bundle.windows.nsis.customLanguageFiles).toEqual({ English: "nsis/English.nsh" });
    const words = read("src-tauri/nsis/English.nsh");
    expect(words).toContain(`LangString deleteAppData \${LANG_ENGLISH} "Also delete my chats, boards, settings and its browser's sign-ins"`);
    expect(words.match(/^LangString /gm)).toHaveLength(27);
    // A new CLI may bring words this copy lacks: compare nsis/English.nsh with its file, then raise the version here.
    expect(JSON.parse(read("node_modules/@tauri-apps/cli/package.json")).version).toBe("2.12.4");
  });
});

describe("an engine pointed at by hand", () => {
  it("is taken by a debug build alone", () => {
    expect(read("src-tauri/src/commands/engine.rs")).toMatch(/pointed_at\(\s*std::env::var_os\(EXE_VARIABLE\),\s*cfg!\(debug_assertions\),?\s*\)/);
  });
});
