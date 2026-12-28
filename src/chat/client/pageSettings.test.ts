// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { beforeEach, expect, it } from "vitest";
import { layoutHash, settingsOf } from "./layout";
import { CARRIED_SETTINGS, keepSetting, keptSettings, readSetting, readSettings, T3_SETTINGS_KEY } from "./pageSettings";

beforeEach(() => localStorage.clear());

it("keeps the settings it names, and drops every other the page writes beside them", () => {
  const raw = JSON.stringify({ chatWidth: "wide", sendShortcut: "mod-enter", browserCustomSearchUrl: "https://example.com/?q=", voiceMicrophones: [{ label: "Desk" }], onboardingCompletedAt: "2026-01-01" });
  expect(JSON.parse(readSetting(T3_SETTINGS_KEY, raw)!)).toEqual({ chatWidth: "wide", sendShortcut: "mod-enter" });
});

it("drops what an earlier version kept for Enter while an agent works: one rule holds in both views", () => {
  expect(readSettings({ [T3_SETTINGS_KEY]: '{"followUpBehavior":"steer","chatWidth":"wide"}' })).toEqual({ [T3_SETTINGS_KEY]: '{"chatWidth":"wide"}' });
});

it("keeps nothing secret or written by the person: no draft, history, consent, theme or sign-in", () => {
  for (const key of [
    "t3code:composer-drafts:v1",
    "t3code:prompt-stash:v2",
    "t3code:thread-search-history:v1",
    "t3code:browser-history:v1",
    "t3code:voice-audio-grant:v1",
    "t3code:voice-cleanup-grant:v1",
    "t3code:themes:v1",
    "t3code:github-routing:x",
    "__proto__",
    "",
  ])
    expect(readSetting(key, "true")).toBeNull();
});

it("reads a switch, a list of links and the Usage page's choices as the page writes them, and nothing else", () => {
  expect(readSetting("t3code.renderMarkdown", "false")).toBe("false");
  expect(readSetting("t3code.renderMarkdown", '{"a":1}')).toBeNull();
  expect(readSetting("t3code.hiddenNavigationEntries", '["usage","pull-requests"]')).toBe('["usage","pull-requests"]');
  expect(readSetting("t3code.hiddenNavigationEntries", '["<b>"]')).toBeNull();
  expect(readSetting("t3code:usage-page-preferences:v1", '{"metric":"cost","windowDays":7,"other":1}')).toBe('{"metric":"cost","windowDays":7}');
  expect(readSetting(T3_SETTINGS_KEY, "{broken")).toBeNull();
  expect(readSetting(T3_SETTINGS_KEY, "[]")).toBeNull();
  expect(readSetting(T3_SETTINGS_KEY, JSON.stringify({ speechCustomWords: ["x".repeat(30_000)] }))).toBeNull();
});

it("carries them over a start: said by the page, kept by the app, in the next page's address", () => {
  keepSetting({ key: T3_SETTINGS_KEY, value: '{"wordWrap":false,"glassOpacity":3}' });
  keepSetting({ key: "t3code.renderTable", value: "true" });
  keepSetting({ key: "t3code:composer-drafts:v1", value: "true" });
  keepSetting(null);
  const kept = { [T3_SETTINGS_KEY]: '{"wordWrap":false}', "t3code.renderTable": "true" };
  expect(keptSettings()).toEqual(kept);
  expect(settingsOf(layoutHash({}, [], false, keptSettings()))).toEqual(kept);
  localStorage.setItem("dp.t3.settings", "{broken");
  expect(keptSettings()).toEqual({});
});

it("reads no harm from an address of anyone's making", () => {
  const hash = `#dp-layout=${encodeURIComponent(JSON.stringify({ "dp:settings": { "t3code:themes:v1": "true", constructor: "true", "t3code.renderTable": "true" } }))}`;
  expect(settingsOf(hash)).toEqual({ "t3code.renderTable": "true" });
  expect(settingsOf("#other")).toEqual({});
  expect(readSettings("text")).toEqual({});
});

it("names settings the page has, at the version it is built from", () => {
  let source: string;
  try {
    source = readFileSync("vendor/t3code/packages/contracts/src/settings.ts", "utf8");
  } catch {
    // The client's source is not on this checkout: `t3/build.mjs` brings it.
    return;
  }
  const schema = source.slice(source.indexOf("export const ClientSettingsSchema"), source.indexOf("export type ClientSettings ="));
  expect(CARRIED_SETTINGS.filter((name) => !new RegExp(`^  ${name}: `, "m").test(schema))).toEqual([]);
});
