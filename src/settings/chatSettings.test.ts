// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as pageSettings from "@/chat/client/pageSettings";

const { T3_SETTINGS_KEY } = pageSettings;
/** The module the store of the last start reads: a start imports both anew. */
let kept = pageSettings;

/** What the page saved before this start: its one object of settings, every field it has. */
const saved = (fields: Record<string, unknown>) => kept.keepSetting({ key: T3_SETTINGS_KEY, value: JSON.stringify(fields) });
/** What an earlier version of the app had kept of it, fields it now fixes included. */
const keptBefore = (fields: Record<string, unknown>) => kept.keepFields(fields);
/** The store as a start of the app reads it: what runs once runs again. */
async function started() {
  vi.resetModules();
  kept = await import("@/chat/client/pageSettings");
  return import("./chatSettings");
}

beforeEach(() => localStorage.clear());

describe("one value for both views", () => {
  it("gives dummyPlane's defaults to a person who chose nothing, where the page's own differ too", async () => {
    const { chatSetting } = await started();
    expect(chatSetting("diffIgnoreWhitespace")).toBe(false);
    expect(chatSetting("sidebarWorkingShelfEnabled")).toBe(false);
    expect(chatSetting("usageLimitsShowUsed")).toBe(true);
    expect(chatSetting("wordWrap")).toBe(true);
    expect(chatSetting("sendShortcut")).toBe("enter");
    expect(chatSetting("timestampFormat")).toBe("locale");
  });

  it("keeps what a person had changed, and takes the page's defaults it saved with it for nobody's choice", async () => {
    keptBefore({ diffIgnoreWhitespace: true, sidebarWorkingShelfEnabled: true, usageLimitsShowUsed: false, wordWrap: false, sendShortcut: "mod-enter", fontSizeInterface: 20 });
    const { chatSetting } = await started();
    expect(chatSetting("wordWrap")).toBe(false);
    expect(chatSetting("sendShortcut")).toBe("mod-enter");
    expect(chatSetting("diffIgnoreWhitespace")).toBe(false);
    expect(chatSetting("sidebarWorkingShelfEnabled")).toBe(false);
    // What has no row any more is kept as it was, and no longer told to the page.
    expect(kept.keptFields()).toEqual({ wordWrap: false, sendShortcut: "mod-enter", fontSizeInterface: 20 });
  });

  it("adopts only once: a value chosen later that equals the page's default stays", async () => {
    const first = await started();
    first.setChatSetting("diffIgnoreWhitespace", true);
    const { chatSetting } = await started();
    expect(chatSetting("diffIgnoreWhitespace")).toBe(true);
  });

  it("tells the page its default for what has no row, and leaves what was saved", async () => {
    keptBefore({ fontSizeInterface: 20, mathRenderingEnabled: true, diffLayout: "split", language: "de" });
    const { pageValues, pageStartSettings } = await started();
    expect(pageValues()).toMatchObject({ fontSizeInterface: 16, mathRenderingEnabled: false, language: "en", diffLayout: "split" });
    expect(pageStartSettings()["t3code.hiddenNavigationEntries"]).toBe("[]");
    // The page writes back what it was told: what was kept is as it was.
    saved(pageValues());
    expect(kept.keptFields()).toMatchObject({ fontSizeInterface: 20, mathRenderingEnabled: true, language: "de" });
    expect(kept.keptFields()).not.toHaveProperty("appearanceContrast");
  });

  it("follows what the page saves, and never turns off what is no longer a choice", async () => {
    const { chatSetting } = await started();
    saved({ wordWrap: false, confirmThreadDelete: false, usageLimitsShowUsed: false });
    expect(chatSetting("wordWrap")).toBe(false);
    expect(chatSetting("confirmThreadDelete")).toBe(true);
    expect(chatSetting("usageLimitsShowUsed")).toBe(true);
  });

  it("takes a kept value that is none of the choices for none", async () => {
    saved({ toolCallVisibility: "everything", wordWrap: "yes" });
    const { chatSetting } = await started();
    expect(chatSetting("toolCallVisibility")).toBe("showAll");
    expect(chatSetting("wordWrap")).toBe(true);
  });

  it("keeps a change made in dummyPlane, tells the page of it, and redraws only for a change", async () => {
    const { chatSettingsStore, onChatSettingSet, setChatSetting, pageStartSettings, pageValues } = await started();
    const told: unknown[] = [];
    onChatSettingSet((values) => told.push(values));
    let drawn = 0;
    chatSettingsStore.subscribe(() => drawn++);
    setChatSetting("toolCallVisibility", "zen");
    expect(told).toEqual([{ toolCallVisibility: "zen" }]);
    expect(kept.keptFields().toolCallVisibility).toBe("zen");
    expect(drawn).toBe(1);
    // The page writes it back as it takes it: nothing changed, so nothing is drawn again.
    saved({ ...pageValues() });
    expect(drawn).toBe(1);
    expect(JSON.parse(pageStartSettings()[T3_SETTINGS_KEY]!)).toMatchObject({ toolCallVisibility: "zen", diffIgnoreWhitespace: false, sidebarWorkingShelfEnabled: false, usageLimitsShowUsed: true, confirmThreadDelete: true });
  });
});
