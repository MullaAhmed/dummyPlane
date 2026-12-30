import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findSettings, settingsIndex } from "./searchIndex";

const read = (file: string) => readFileSync(`src/${file}`, "utf8");
/** What draws the rows of the Settings page. */
const sources = [
  ...["AdvancedGroup", "AgentsSection", "AlertsSection", "AppearanceSection", "BackgroundSection", "CanvasSection", "ChatSection", "ClockGroup", "FullAutoGroup", "HelpSection", "KeepRunningGroup", "SnoozeRow", "TextSection", "UpdatesSection"].map((name) => `settings/sections/${name}.tsx`),
  "chat/beside/browser/AgentAccess.tsx",
  "chat/beside/browser/NativeSetting.tsx",
  "modelProxy/ModelProxyGroup.tsx",
  "webAccess/WebAccessSection.tsx",
  "worktrees/page/AgentsFolder.tsx",
  "worktrees/page/NewWorktrees.tsx",
  "worktrees/page/ScratchList.tsx",
].map(read);
/** Each row's mark: its `data-setting`, or the `name` a switch or a list of choices turns into one; the two made by a template are written out. */
const drawn = new Set([...sources.flatMap((source) => [...source.matchAll(/(?:<(?:Toggle|ChoiceRow)\s+name=|data-setting=)"([A-Za-z-]+)"/g)].map((match) => match[1])), "text-app", "text-terminal", "web-access-wifi", "web-access-tailscale"]);
/** A line under a row, not a row. */
const NOT_A_ROW = ["default-preset-pointer"];
const marks = (selectors: (string | null | undefined)[]) => selectors.flatMap((selector) => selector?.match(/^\[data-setting="(.+)"\]$/)?.[1] ?? []);

describe("Settings' search", () => {
  const all = settingsIndex();

  it("finds every row the page draws, and names none it does not", () => {
    const listed = new Set(marks(all.map((one) => one.at)));
    expect([...drawn].filter((setting) => !listed.has(setting!) && !NOT_A_ROW.includes(setting!))).toEqual([]);
    expect(marks(all.flatMap((one) => [one.at, one.or])).filter((setting) => !drawn.has(setting))).toEqual([]);
  });

  it("matches every word, names before hints", () => {
    expect(findSettings(all, "  ").length).toBe(0);
    expect(findSettings(all, "wrap lines").map((one) => one.name)).toEqual(["Wrap long lines"]);
    const alerts = findSettings(all, "alert").map((one) => one.name);
    expect(alerts[0]).toBe("Alert when an agent finishes");
    // By its hint alone.
    expect(findSettings(all, "graphics memory").map((one) => one.name)).toEqual(["Frost"]);
  });
});
