import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { commandHidden, HIDDEN, HIDDEN_IN_APP, pageHidden, PLACES, placeOf, settingHidden } from "./shown";

const SETTINGS = path.join(__dirname, "../vendor/t3code/apps/web/src/components/settings");
/** Upstream's source is fetched by the build (`t3/build.mjs`), not kept in the repo. */
const theirs = (() => {
  try {
    return readdirSync(SETTINGS)
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .map((file) => readFileSync(path.join(SETTINGS, file), "utf8"))
      .join("\n");
  } catch {
    return null;
  }
})();

describe("what the page's settings show here", () => {
  it.skipIf(theirs === null)("names only rows and sections the page has", () => {
    expect([...HIDDEN, ...HIDDEN_IN_APP].filter((id) => !theirs!.includes(`"${id}"`))).toEqual([]);
  });

  it("draws what changes how the page looks or behaves", () => {
    for (const id of ["send-shortcut", "chat-width", "sidebar-row-layout", "snooze", "auto-settle", "keybindings", undefined]) expect(settingHidden(id, true)).toBe(false);
  });

  it("draws nothing that is then refused", () => {
    for (const id of ["default-permissions", "follow-ups", "follow-up-behavior", "default-model", "guest-links", "workflows-beta", "auto-resume-limited-threads", "storage-cleanup"]) expect(settingHidden(id, false)).toBe(true);
  });

  it("leaves a browser the notifications the app shows by itself in its window", () => {
    expect(settingHidden("thread-notifications", true)).toBe(true);
    expect(settingHidden("thread-notifications", false)).toBe(false);
  });

  it("lists no shortcut for what is not here, by its command or by the id the search gives it", () => {
    for (const command of ["terminal.split", "composer.dictation", "script.test.run", "theme.next"]) {
      expect(commandHidden(command)).toBe(true);
      expect(settingHidden(`keybinding-${command}`, true)).toBe(true);
    }
    for (const command of ["terminal.toggle", "chat.new", "composer.sendAlternate"]) expect(commandHidden(command)).toBe(false);
  });

  it("leads from a page dummyPlane sets itself to its own place, and says when there is none", () => {
    expect(pageHidden("/settings/providers")).toBe(true);
    expect(placeOf("/settings/providers")?.place).toBe("agents");
    expect(placeOf("/settings/access")?.place).toBe("web-access");
    expect(pageHidden("/settings/scheduled-tasks")).toBe(true);
    expect(placeOf("/settings/scheduled-tasks")).toBeUndefined();
    expect(pageHidden("/settings/chat")).toBe(false);
    expect(pageHidden("/settings")).toBe(false);
    expect(pageHidden("/env/thread")).toBe(false);
    expect(new Set(PLACES.map(({ place }) => place)).size).toBe(PLACES.length);
  });
});
