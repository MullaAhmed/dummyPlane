// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { mirroredLook, paletteLook } from "@/theme/glass";
import { appInk, TEXT_VARS } from "@/theme/textInk";
import { DEFAULT_GROUND_SETTINGS, groundStore, terminalGround, terminalGroundFeed } from "./ground";
import { loadTextColors, NO_TEXT_COLORS, previewTextColor, readTextColors, SAVE_AFTER_MS, setTextColor, TEXT_COLOR_KEY, textColorStore } from "./textColor";
import { setThemeChoice, startTheme, themeStore } from "./theme";

const root = document.documentElement;
const value = (name: string) => root.style.getPropertyValue(name);
const kept = () => JSON.parse(localStorage.getItem("dp.ground")!) as { look: Record<string, string> };
let stored: unknown;
let saved: { key: string; value: unknown }[];
const colours = () => saved.filter(({ key }) => key === TEXT_COLOR_KEY).map((entry) => entry.value);

startTheme();

beforeEach(() => {
  stored = null;
  saved = [];
  mockIPC((cmd, args) => {
    const { key, value: next } = (args ?? {}) as { key: string; value: unknown };
    if (cmd === "get_setting") return key === TEXT_COLOR_KEY ? stored : null;
    if (cmd === "set_setting") saved.push({ key, value: structuredClone(next) });
    return null;
  });
  localStorage.clear();
  groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null, failed: null });
  themeStore.setState({ choice: "calm" });
  textColorStore.setState(NO_TEXT_COLORS);
});
afterEach(() => {
  vi.useRealTimers();
  textColorStore.setState(NO_TEXT_COLORS);
  themeStore.setState({ choice: "expressive" });
  clearMocks();
});

describe("the setting", () => {
  it("reads a colour per text and per palette, and anything else as the theme's own", () => {
    expect(readTextColors({ app: { calm: "#1e3a5f" }, terminal: { expressive: "#F5CF8A" } })).toEqual({ app: { calm: "#1E3A5F" }, terminal: { expressive: "#F5CF8A" } });
    for (const raw of [null, undefined, "red", 4, [], { app: "red", terminal: null }, { app: { calm: "red", expressive: "#FFF" }, terminal: { electric: "#FFFFFF", calm: "url(x)" } }]) {
      expect(readTextColors(raw), JSON.stringify(raw)).toEqual(NO_TEXT_COLORS);
    }
  });

  it("is read at the start, and an unreadable one keeps the theme's own", async () => {
    stored = { app: { calm: "#1E3A5F" }, terminal: {} };
    await loadTextColors();
    expect(textColorStore.getState()).toEqual({ app: { calm: "#1E3A5F" }, terminal: {} });
    textColorStore.setState(NO_TEXT_COLORS);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockIPC(() => Promise.reject(new Error("closed")));
    await loadTextColors();
    expect(textColorStore.getState()).toEqual(NO_TEXT_COLORS);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("saves a pick at once, as it was picked, and the theme's own by dropping it", async () => {
    await setTextColor("app", "calm", "#fff3b0");
    await setTextColor("terminal", "expressive", "#F5CF8A");
    await setTextColor("app", "calm", null);
    expect(colours()).toEqual([
      { app: { calm: "#FFF3B0" }, terminal: {} },
      { app: { calm: "#FFF3B0" }, terminal: { expressive: "#F5CF8A" } },
      { app: {}, terminal: { expressive: "#F5CF8A" } },
    ]);
  });

  it("draws each colour a drag passes through and saves the last one, once", async () => {
    vi.useFakeTimers();
    for (const color of ["#100000", "#200000", "#300000"]) {
      previewTextColor("app", "calm", color);
      expect(value("--dp-text")).toBe(color);
      await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS / 2);
    }
    expect(colours()).toEqual([]);
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS);
    expect(colours()).toEqual([{ app: { calm: "#300000" }, terminal: {} }]);
  });

  it("saves once when a pick follows a drag at once: the drag's own save is dropped", async () => {
    vi.useFakeTimers();
    previewTextColor("app", "calm", "#300000");
    await setTextColor("app", "calm", null);
    await vi.advanceTimersByTimeAsync(SAVE_AFTER_MS * 2);
    expect(colours()).toEqual([{ app: {}, terminal: {} }]);
  });
});

describe("the app's text on the page", () => {
  it("writes the text and its quieter steps, and gives the theme's own back on a reset", async () => {
    const before = [...TEXT_VARS].map(value);
    await setTextColor("app", "calm", "#1E3A5F");
    const look = paletteLook("calm", 20, 0.6, true);
    const { vars } = appInk("calm", "#1E3A5F", look);
    for (const name of TEXT_VARS) expect(value(name), name).toBe(vars[name]);
    // The status colours and the veils are the palette's.
    for (const name of ["--dp-ok", "--dp-wait", "--dp-danger", "--dp-line-strong", "--dp-glass-soft"] as const) expect(value(name), name).toBe(look.vars[name]);
    await setTextColor("app", "calm", null);
    expect([...TEXT_VARS].map(value)).toEqual(before);
    expect(value("--dp-text")).toBe("");
    expect(value("--dp-text-2")).toBe("#315344");
  });

  it("is each palette's own: a change of theme takes the colour of that theme, or none", async () => {
    await setTextColor("app", "calm", "#1E3A5F");
    await setThemeChoice("expressive");
    expect(value("--dp-text")).toBe("");
    await setTextColor("app", "expressive", "#BFD9F7");
    expect(value("--dp-text")).toBe("#BFD9F7");
    await setThemeChoice("calm");
    expect(value("--dp-text")).toBe("#1E3A5F");
  });

  it("is fitted again when the panes change, from the colour that was picked", async () => {
    await setThemeChoice("expressive");
    await setTextColor("app", "expressive", "#E0B020");
    expect(value("--dp-text")).toBe("#E0B020");
    groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "aurora" } });
    expect(value("--dp-text")).not.toBe("#E0B020");
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS });
    expect(value("--dp-text")).toBe("#E0B020");
  });

  it("is mirrored for the first paint, and leaves the mirror when it is reset", async () => {
    await setTextColor("app", "calm", "#1E3A5F");
    expect(kept().look["--dp-text"]).toBe("#1E3A5F");
    expect(kept().look["--dp-text-2"]).toBe(value("--dp-text-2"));
    await setTextColor("app", "calm", null);
    expect(kept().look).toEqual(mirroredLook(paletteLook("calm", 20, 0.6, true)));
  });
});

describe("the terminals' text", () => {
  it("is part of the ground they follow, and tells them when it changes", async () => {
    const heard = vi.fn();
    const stop = terminalGroundFeed.subscribe(heard);
    await setTextColor("terminal", "calm", "#B5E3BE");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(terminalGround().text).toEqual({ calm: "#B5E3BE" });
    // The app's own text is not theirs.
    expect(value("--dp-text")).toBe("");
    stop();
    await setTextColor("terminal", "calm", null);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
