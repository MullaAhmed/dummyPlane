// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { errorToasts } from "@/lib/errorToast.testkit";
import {
  DEFAULT_THEME,
  PALETTES,
  currentPalette,
  currentTheme,
  loadThemeSettings,
  readThemeChoice,
  setThemeChoice,
  startTheme,
  themeStore,
  type ThemeChoice,
} from "./theme";
import { frostsTerminals } from "@/nodes/terminal/frost";

const root = document.documentElement;

beforeEach(() => {
  themeStore.setState({ choice: "expressive" });
  delete root.dataset.palette;
  delete root.dataset.theme;
  delete root.dataset.transparency;
  root.removeAttribute("data-terminal-frost");
  localStorage.clear();
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

describe("palettes", () => {
  it("are two, each with its English name and the color scheme it declares: Expressive on Glass's cooler canvas", () => {
    expect(Object.keys(PALETTES).sort()).toEqual(["calm", "expressive"]);
    expect(PALETTES.calm).toMatchObject({ name: "Calm and Playful", scheme: "light", canvas: "#EDE3CC" });
    expect(PALETTES.expressive).toMatchObject({ name: "Dark and Expressive", scheme: "dark", canvas: "#0E1016" });
  });

  it("default to expressive", () => {
    expect(DEFAULT_THEME).toBe("expressive");
    expect(themeStore.getState().choice).toBe("expressive");
    expect(currentTheme()).toBe("dark");
  });

  it("are the only theme setting: no transparency option, every surface opaque", () => {
    expect(themeStore.getInitialState()).toEqual({ choice: "expressive" });
  });
});

describe("reading the saved settings", () => {
  it("reads each palette id as it is", () => {
    expect(readThemeChoice("calm")).toBe("calm");
    expect(readThemeChoice("expressive")).toBe("expressive");
  });

  it("reads Glass, folded into Expressive, as Expressive", () => {
    expect(readThemeChoice("glass")).toBe("expressive");
  });

  it("falls back to expressive for anything else, including the old system, light and dark choices", () => {
    for (const old of ["system", "light", "dark", "electric"]) expect(readThemeChoice(old)).toBe("expressive");
    for (const junk of ["bleu", 3, null, undefined, {}]) expect(readThemeChoice(junk)).toBe("expressive");
  });
});

describe("startTheme", () => {
  it("paints the default palette and its scheme", () => {
    startTheme();
    expect(root.dataset.palette).toBe("expressive");
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
  });

  it("writes the palette and the scheme it declares when the choice changes", () => {
    startTheme();
    themeStore.setState({ choice: "calm" });
    expect(root.dataset.palette).toBe("calm");
    expect(root.dataset.theme).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    themeStore.setState({ choice: "expressive" });
    expect(root.dataset.palette).toBe("expressive");
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
  });

  it("does not follow Windows: the scheme is the palette's", () => {
    startTheme();
    themeStore.setState({ choice: "calm" });
    expect(currentPalette()).toBe("calm");
    expect(currentTheme()).toBe("light");
  });

  it("writes no transparency switch on the root, in any palette: the surfaces are opaque", () => {
    startTheme();
    for (const choice of Object.keys(PALETTES) as ThemeChoice[]) {
      themeStore.setState({ choice });
      expect(root.dataset.transparency, choice).toBeUndefined();
    }
  });

  it("marks the root for frosted terminals exactly while their gate holds: in every palette (nodes/terminal/frost.ts)", () => {
    startTheme();
    for (const choice of Object.keys(PALETTES) as ThemeChoice[]) {
      themeStore.setState({ choice });
      expect(root.hasAttribute("data-terminal-frost"), choice).toBe(frostsTerminals(choice));
      expect(root.hasAttribute("data-terminal-frost"), choice).toBe(true);
    }
  });
});

describe("loadThemeSettings", () => {
  it("reads the saved palette, the text's colours and the ground, nothing else: a transparency an older version saved is ignored", async () => {
    const asked: string[] = [];
    mockIPC((cmd, args) => {
      if (cmd !== "get_setting") return;
      const { key } = args as { key: string };
      asked.push(key);
      return key === "ui.theme" ? "calm" : "on";
    });
    startTheme();
    await loadThemeSettings();
    expect(themeStore.getState()).toEqual({ choice: "calm" });
    // The text's colours do not wait for the palette; the ground does, for what the palette says of it.
    expect(asked).toEqual(["ui.textColor", "ui.theme", "ui.ground"]);
    expect(root.dataset.palette).toBe("calm");
    expect(root.dataset.transparency).toBeUndefined();
  });

  it("maps an old saved choice to expressive", async () => {
    mockIPC((cmd, args) => {
      if (cmd !== "get_setting") return;
      return (args as { key: string }).key === "ui.theme" ? "light" : null;
    });
    await loadThemeSettings();
    expect(themeStore.getState()).toEqual({ choice: "expressive" });
  });

  it("reads a saved Glass as expressive, mirrors that for the first paint, and keeps the picture Glass showed", async () => {
    localStorage.setItem("dp.theme", "glass");
    mockIPC((cmd, args) => {
      if (cmd !== "get_setting") return;
      return (args as { key: string }).key === "ui.theme" ? "glass" : null;
    });
    startTheme();
    await loadThemeSettings();
    expect(themeStore.getState()).toEqual({ choice: "expressive" });
    expect(root.dataset.palette).toBe("expressive");
    expect(localStorage.getItem("dp.theme")).toBe("expressive");
    // No ground saved: Glass drew its default picture, which stays.
    expect(root.dataset.ground).toBe("aurora");
  });

  it("gives anyone else with no ground saved the plain background", async () => {
    mockIPC((cmd, args) => {
      if (cmd !== "get_setting") return;
      return (args as { key: string }).key === "ui.theme" ? "calm" : null;
    });
    startTheme();
    await loadThemeSettings();
    expect(root.dataset.ground).toBe("plain");
  });

  it("reads a saved Electric (a palette since removed) as expressive, and mirrors that for the first paint", async () => {
    localStorage.setItem("dp.theme", "electric");
    mockIPC((cmd, args) => {
      if (cmd !== "get_setting") return;
      return (args as { key: string }).key === "ui.theme" ? "electric" : null;
    });
    startTheme();
    await loadThemeSettings();
    expect(themeStore.getState()).toEqual({ choice: "expressive" });
    expect(root.dataset.palette).toBe("expressive");
    expect(root.dataset.theme).toBe("dark");
    expect(localStorage.getItem("dp.theme")).toBe("expressive");
  });

  it("keeps the defaults, without error, when the settings are unreadable or cannot be read", async () => {
    mockIPC((cmd) => (cmd === "get_setting" ? 42 : undefined));
    await loadThemeSettings();
    expect(themeStore.getState()).toEqual({ choice: "expressive" });
    mockIPC(() => {
      throw new Error("base locked");
    });
    await expect(loadThemeSettings()).resolves.toBeUndefined();
    expect(themeStore.getState()).toEqual({ choice: "expressive" });
  });
});

describe("changing the settings", () => {
  it("applies at once, saves the choice and mirrors it for the first paint", async () => {
    const saved: unknown[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "set_setting") saved.push(args);
    });
    startTheme();
    await setThemeChoice("calm");
    expect(root.dataset.palette).toBe("calm");
    expect(root.dataset.theme).toBe("light");
    expect(root.dataset.transparency).toBeUndefined();
    expect(localStorage.getItem("dp.theme")).toBe("calm");
    expect(localStorage.getItem("dp.transparency")).toBeNull();
    expect(saved).toEqual([{ key: "ui.theme", value: "calm" }]);
  });

  it("keeps the choice for the session and says so when it cannot be saved", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    mockIPC(() => {
      throw new Error("disk full");
    });
    startTheme();
    await setThemeChoice("calm");
    expect(root.dataset.palette).toBe("calm");
    expect(errorToasts(error)).toEqual([{ title: "Could not save the setting", description: expect.stringContaining("It applies until dummyPlane restarts") }]);
  });
});
