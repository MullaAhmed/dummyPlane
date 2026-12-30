import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CARRIED_SETTINGS, FIXED_SETTINGS } from "@/chat/client/pageSettings";
import { pageHidden, settingHidden } from "../../t3/shown";
import { PAGE_ROWS, placeOfPageSetting, WITHOUT_ROW } from "./pageRows";

/** Every setting the page's search knows, with its page (`node t3/rows.mjs` after a sync). */
const rows = JSON.parse(readFileSync("t3/setting-rows.json", "utf8")) as [string, string][];
const shown = rows.filter(([id, page]) => !settingHidden(id, true) && !pageHidden(page));
/** Every `data-setting` the app's sections draw. */
const drawn = ["sections.tsx", "sections/GeneralSection.tsx", "sections/ChatSection.tsx", "sections/SnoozeRow.tsx", "sections/ClockGroup.tsx", "sections/HelpSection.tsx", "sections/UpdatesSection.tsx", "sections/TextSection.tsx", "sections/AppearanceSection.tsx"].map((file) => readFileSync(`src/settings/${file}`, "utf8")).join("\n");

describe("the page's settings have one place each, in dummyPlane's", () => {
  it("lists what an update of the page can bring", () => {
    expect(rows.length).toBeGreaterThan(150);
    expect(shown.length).toBeGreaterThan(40);
  });

  it("gives every setting the page still shows a place", () => {
    expect(shown.map(([id]) => id).filter((id) => !(id in PAGE_ROWS))).toEqual([]);
  });

  it("names no setting the page does not have, and no row the app does not draw", () => {
    const known = new Set(rows.map(([id]) => id));
    expect(Object.keys(PAGE_ROWS).filter((id) => !known.has(id))).toEqual([]);
    // A switch row's name is the setting's own, given to `Toggle` as `name`.
    const missing = Object.values(PAGE_ROWS).flatMap(([, row]) => (row && !drawn.includes(`"${row}"`) ? [row] : []));
    expect(missing).toEqual([]);
  });

  it("has each setting in dummyPlane's Settings, or fixed by the app, or changed elsewhere in the page", () => {
    const rowless = shown.map(([id]) => id).filter((id) => PAGE_ROWS[id] && !PAGE_ROWS[id]![1]);
    expect(rowless.filter((id) => !(id in WITHOUT_ROW))).toEqual([]);
    // Text size stands in for the page's font rows, whose own values are fixed.
    expect(Object.keys(WITHOUT_ROW).filter((id) => ![undefined, "textSize"].includes(PAGE_ROWS[id]?.[1]))).toEqual([]);
    // A fixed value is one the app carries, or it would never reach the page.
    const fixed = Object.values(WITHOUT_ROW).flatMap((why) => ("fixed" in why ? why.fixed : []));
    expect(fixed.sort()).toEqual(Object.keys(FIXED_SETTINGS).filter((name) => name !== "sidebarThreadSortOrder").sort());
    expect(Object.keys(FIXED_SETTINGS).filter((name) => !(CARRIED_SETTINGS as readonly string[]).includes(name))).toEqual([]);
  });

  it("leads a link to its row, and a page's to its section", () => {
    expect(placeOfPageSetting("voice", "read-aloud")).toEqual({ section: "chat", row: "readAloud" });
    expect(placeOfPageSetting("keybindings", "keybinding-chat.new")).toEqual({ section: "general", row: "keyboard-shortcuts" });
    expect(placeOfPageSetting("appearance", "typography")).toEqual({ section: "themes" });
    expect(placeOfPageSetting("providers", "")).toEqual({ section: "agents" });
    expect(placeOfPageSetting("tools", "")).toEqual({ plugins: true });
    expect(placeOfPageSetting("", "")).toEqual({ section: "general" });
    expect(placeOfPageSetting("something-new", "hasOwnProperty")).toEqual({ section: "general" });
  });
});
