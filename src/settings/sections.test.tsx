// @vitest-environment happy-dom
import { shortcutsWindowStore } from "@/commands/shortcutsWindow";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "@/agents/agentsStore";
import { ARRANGE_LAYOUTS } from "@/agents/arrangeLayout";
import { defaultAgentStore } from "@/agents/defaultAgent";
import { AGENT_IDS } from "@/ipc/pty";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { finishAlertsStore } from "@/app/finishAlertsSetting";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { proxyModelsStore } from "@/modelProxy/models";
import { readLadders } from "@/mission/router";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { DEFAULT_GROUND_SETTINGS, groundStore } from "@/app/ground";
import { NO_TEXT_COLORS, textColorStore } from "@/app/textColor";
import { themeStore } from "@/app/theme";
import { updatesStore } from "@/app/updates";
import { fleetAgentStore } from "@/fleet/fleetAgent";
import { memoryStore } from "@/memory/memoryStore";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { LANE_TOP } from "@/shell/layout";
import { messages } from "@/i18n";
import { settingsMessages } from "./messages";
import { toast } from "sonner";
import { closeLibrary, libraryPageStore } from "@/libraryPage/libraryPageStore";
import { SettingsHost } from "./SettingsPage";
import { openSettings, openSettingsAt, settingsPageStore } from "./settingsStore";
import type { SettingsSectionId } from "./sections";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let saved: { key: string; value: unknown }[];
/** What `list_agents` finds: Claude and Codex, not Gemini. */
const agentsFound = AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "codex" || id === "shell" || id === "custom" }));

beforeEach(async () => {
  saved = [];
  mockIPC((cmd, args) => {
    if (cmd === "set_setting") saved.push(args as { key: string; value: unknown });
    if (cmd === "list_agents") return agentsFound;
    if (cmd === "list_shells") return [];
    return cmd === "get_setting" ? null : undefined;
  });
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  defaultAgentStore.setState({ choice: "last", last: null });
  settingsPageStore.setState({ open: false, section: null });
  modelRouterStore.setState({ on: true, levels: {} });
  arrangeLayoutStore.setState({ layout: "grid" });
  finishAlertsStore.setState({ enabled: true });
  subagentSettingsStore.setState({ terminals: true, maxSpawned: 6, stopFinished: true, stopIdle: true, lowPriority: true, lowPriorityLive: true, codexGuard: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SettingsHost />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

async function show(section: SettingsSectionId) {
  await act(async () => openSettings(section));
  return document.querySelector<HTMLElement>(`[data-section-content="${section}"]`)!;
}

/** The names a section's rows and buttons show. */
const names = (content: HTMLElement) => [...content.querySelectorAll("label span:first-child, button")].map((el) => el.textContent?.trim()).filter(Boolean);

it("offers the check of Codex terminals' deletes on Windows, where there is one, and nowhere else", async () => {
  const agent = vi.spyOn(navigator, "userAgent", "get");
  for (const [system, rows] of [["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 1], ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0], ["Mozilla/5.0 (X11; Linux x86_64)", 0]] as const) {
    agent.mockReturnValue(system);
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(<SettingsHost />));
    const content = await show("agents");
    expect(content.querySelectorAll('[data-setting="codex-guard"]').length, system).toBe(rows);
  }
  agent.mockRestore();
});

it("holds every setting the gear menu offered, each in its section", async () => {
  const expected: Record<string, string[]> = {
    // General holds what four sections held: the alerts, the canvas's layout, the updates and help.
    general: [
      "Windows notifications",
      "Go to agents that ask",
      "Alert when an agent finishes",
      "Auto-arrange",
      "Arrange layout",
      "Check automatically",
      "Check now",
      "Troubleshooting",
      "Open the logs folder",
    ],
    agents: ["New agents run on", "Fleets run on", "Sub-agents as terminals", "Stop finished agents", "Model router"],
    // Themes: the palettes, the text's colours, then the background and the glass every palette shares.
    themes: ["Calm and Playful", "Dark and Expressive", "App text", "Terminal text", "Background", "Glass"],
  };
  for (const [section, wanted] of Object.entries(expected)) {
    const text = (await show(section as SettingsSectionId)).textContent ?? "";
    for (const name of wanted) expect(text, `${section}: ${name}`).toContain(name);
  }
  // A list to choose from, not a submenu: Sub-agents at once and Arrange layout.
  expect((await show("agents")).querySelector('[data-setting="max-spawned"] [role="combobox"]')?.textContent).toBe("6");
  expect((await show("general")).querySelector('[data-setting="arrange-layout"] [role="combobox"]')?.textContent).toBe("Grid");
});

it("stands an on/off setting's switch level with its name, however long what it does runs", async () => {
  const content = await show("agents");
  const box = content.querySelector<HTMLElement>('[data-setting="stop-finished"] [role="switch"]')!;
  expect([...box.parentElement!.classList]).toEqual(expect.arrayContaining(["self-start", "h-10"]));
});

it("gives a list to choose from the width of its choice, and its explanation the rest of the row", async () => {
  for (const [section, setting] of [["general", "arrange-layout"], ["agents", "default-agent"]] as const) {
    const trigger = (await show(section)).querySelector<HTMLElement>(`[data-setting="${setting}"] [role="combobox"]`)!;
    expect([...trigger.classList], setting).toEqual(expect.arrayContaining(["w-auto", "min-w-32", "max-w-56"]));
  }
});

it("opens the licences with the app's own chevron", async () => {
  const content = await show("general");
  expect(content.querySelector("[data-licences] summary svg")).not.toBeNull();
  expect(content.querySelector("[data-licences] summary")!.classList.contains("list-none")).toBe(true);
});

describe("Themes", () => {
  it("offers the two palettes as one choice, the current one marked, and the background under either", async () => {
    for (const choice of ["calm", "expressive"] as const) {
      themeStore.setState({ choice });
      const content = await show("themes");
      const options = [...content.querySelectorAll<HTMLElement>("[data-palette-choice]")];
      expect(options.map((option) => option.getAttribute("aria-label"))).toEqual(["Calm and Playful", "Dark and Expressive"]);
      expect(options.map((option) => option.getAttribute("aria-checked"))).toEqual(choice === "calm" ? ["true", "false"] : ["false", "true"]);
      expect(names(content)).not.toContain(undefined);
      expect(content.querySelector("[data-ground-preview]"), choice).not.toBeNull();
    }
    expect((await show("general")).querySelector("[data-palette-choice]")).toBeNull();
    themeStore.setState({ choice: "expressive" });
  });

  it("marks a swatch the keyboard is on apart from the chosen one's ring", async () => {
    const swatch = (await show("themes")).querySelector<HTMLElement>('[data-setting="text-app"] [role="radio"][aria-checked="true"]')!;
    expect(swatch.className).toContain("focus-visible:outline-offset-[5px]");
    expect(swatch.className).toContain("focus-visible:outline-solid");
  });

  describe("Text", () => {
    const row = (slot: "app" | "terminal") => document.querySelector<HTMLElement>(`[data-section-content="themes"] [data-setting="text-${slot}"]`)!;
    const swatches = (slot: "app" | "terminal") => [...row(slot).querySelectorAll<HTMLElement>('[role="radio"]')];
    const checked = (slot: "app" | "terminal") => swatches(slot).filter((swatch) => swatch.getAttribute("aria-checked") === "true").map((swatch) => swatch.getAttribute("aria-label"));
    const reset = (slot: "app" | "terminal") => row(slot).querySelector<HTMLElement>("[data-text-reset]");
    const said = (slot: "app" | "terminal") => row(slot).querySelector("[data-text-moved]")!.textContent;
    const colours = () => saved.filter(({ key }) => key === "ui.textColor").map(({ value }) => value);

    beforeEach(() => {
      themeStore.setState({ choice: "calm" });
      groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null });
      textColorStore.setState(NO_TEXT_COLORS);
    });
    afterEach(() => {
      textColorStore.setState(NO_TEXT_COLORS);
      themeStore.setState({ choice: "expressive" });
    });

    it("starts on the theme's own colour, offers a few that suit the palette and any other, and no Reset", async () => {
      await show("themes");
      expect(swatches("app").map((swatch) => swatch.getAttribute("aria-label"))).toEqual(["The theme's own", "Charcoal", "Navy", "Teal", "Plum", "Walnut"]);
      expect(swatches("terminal").map((swatch) => swatch.getAttribute("aria-label"))).toEqual(["The theme's own", "White", "Amber", "Mint", "Sky", "Rose"]);
      for (const slot of ["app", "terminal"] as const) {
        expect(checked(slot)).toEqual(["The theme's own"]);
        expect(row(slot).querySelector('input[type="color"]')!.getAttribute("aria-label")).toBe("Custom color");
        expect(reset(slot)).toBeNull();
        expect(said(slot)).toBe("");
      }
      // The other palette has its own.
      await act(async () => themeStore.setState({ choice: "expressive" }));
      expect(swatches("app").map((swatch) => swatch.getAttribute("aria-label"))).toEqual(["The theme's own", "Cream", "Mint", "Sky", "Lavender", "Rose"]);
    });

    it("takes a swatch for this theme alone, saved, with a Reset that gives the theme's own back and goes", async () => {
      await show("themes");
      await act(async () => swatches("app")[2].click());
      expect(textColorStore.getState()).toEqual({ app: { calm: "#1E3A5F" }, terminal: {} });
      expect(checked("app")).toEqual(["Navy"]);
      expect(reset("app")!.getAttribute("aria-label")).toBe("Reset App text");
      expect(reset("terminal")).toBeNull();
      // A press on the chosen one leaves it chosen.
      await act(async () => swatches("app")[2].click());
      expect(checked("app")).toEqual(["Navy"]);
      await act(async () => reset("app")!.click());
      expect(checked("app")).toEqual(["The theme's own"]);
      expect(reset("app")).toBeNull();
      expect(colours()).toEqual([{ app: { calm: "#1E3A5F" }, terminal: {} }, { app: {}, terminal: {} }]);
    });

    it("says when a colour was moved to stay readable, and shows the terminal's line in the one drawn", async () => {
      await show("themes");
      await act(async () => textColorStore.setState({ app: { calm: "#FFF3B0" }, terminal: { calm: "#0A1F66" } }));
      expect([said("app"), said("terminal")]).toEqual(["Darkened to stay readable", "Lightened to stay readable"]);
      // Neither is a swatch: the pipette's round wears it.
      for (const slot of ["app", "terminal"] as const) {
        expect(checked(slot)).toEqual([]);
        expect(row(slot).querySelector('[data-custom-color="chosen"]')).not.toBeNull();
      }
      const sample = row("terminal").querySelector<HTMLElement>("[data-terminal-sample]")!;
      expect(sample.style.color).not.toBe("");
      expect(sample.style.color.toUpperCase()).not.toBe("#0A1F66");
      await act(async () => textColorStore.setState({ app: { calm: "#1E3A5F" }, terminal: { calm: "#B5E3BE" } }));
      expect([said("app"), said("terminal")]).toEqual(["", ""]);
      expect(sample.style.color.toUpperCase()).toBe("#B5E3BE");
    });

    it("draws what the colour picker passes through as it is dragged", async () => {
      await show("themes");
      const input = row("app").querySelector<HTMLInputElement>('input[type="color"]')!;
      expect(input.value).toBe("#173f32");
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "#5a2a5a");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((frame) => requestAnimationFrame(frame));
      });
      expect(textColorStore.getState().app).toEqual({ calm: "#5A2A5A" });
      expect(reset("app")).not.toBeNull();
      await vi.waitFor(() => expect(colours()).toEqual([{ app: { calm: "#5A2A5A" }, terminal: {} }]));
    });
  });

  it("shows the background in every palette: Plain first and chosen by default, the built-in pictures, Choose picture; Dim for a picture; the picture, Remove and Blur once one is kept", async () => {
    themeStore.setState({ choice: "calm" });
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null });
    let content = await show("themes");
    expect(content.querySelector("[data-ground-preview]")).not.toBeNull();
    const grounds = () => [...content.querySelectorAll<HTMLElement>("[data-ground-choice]")];
    expect(grounds().map((choice) => choice.getAttribute("aria-label"))).toEqual(["Plain", "Aurora", "Dusk", "Tide", "Graphite"]);
    expect(grounds().map((choice) => choice.getAttribute("aria-checked"))).toEqual(["true", "false", "false", "false", "false"]);
    expect(names(content)).toContain("Choose picture");
    expect(content.querySelector('[data-ground-action="remove"]')).toBeNull();
    // Plain has no picture to veil or soften.
    expect(content.querySelector('[data-setting="ground-dim"]')).toBeNull();
    expect(content.querySelector('[data-setting="ground-blur"]')).toBeNull();
    // A built-in picture: Dim, held to the palette's floor (Calm's 55 %, Expressive's 45 %).
    await act(async () => groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "dusk" } }));
    content = await show("themes");
    expect(content.querySelector('[data-setting="ground-dim"] [role="slider"]')?.getAttribute("aria-valuetext")).toBe("55%");
    expect(content.querySelector('[data-setting="ground-dim"] [role="slider"]')?.getAttribute("aria-valuemin")).toBe("0.55");
    themeStore.setState({ choice: "expressive" });
    content = await show("themes");
    expect(content.querySelector('[data-setting="ground-dim"] [role="slider"]')?.getAttribute("aria-valuetext")).toBe("45%");
    expect(content.querySelector('[data-setting="ground-blur"]')).toBeNull();
    await act(async () => groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png", blur: 8 } }));
    content = await show("themes");
    expect(grounds().map((choice) => choice.getAttribute("aria-label"))).toEqual(["Plain", "Aurora", "Dusk", "Tide", "Graphite", "Your picture"]);
    expect(grounds()[5].getAttribute("aria-checked")).toBe("true");
    expect(names(content)).toEqual(expect.arrayContaining(["Replace picture", "Remove picture"]));
    expect(content.querySelector('[data-setting="ground-blur"] [role="slider"]')?.getAttribute("aria-valuetext")).toBe("8 px");
    await act(async () => groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS }));
    themeStore.setState({ choice: "expressive" });
  });

  it("gives the panes their own group under the background: Frost, Opacity and Terminal opacity, for every ground, Calm's terminals held to 85 %", async () => {
    themeStore.setState({ choice: "expressive" });
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null });
    let content = await show("themes");
    const slider = (setting: string) => content.querySelector<HTMLElement>(`[data-setting="${setting}"] [role="slider"]`);
    const groups = () => [...content.querySelectorAll("[data-settings-group] h4")].map((heading) => heading.textContent);
    expect(groups()).toEqual(expect.arrayContaining(["Background", "Glass"]));
    // The defaults: 20 px of frost, 60 % of tint, a terminal at 85 %.
    expect(slider("glass-frost")?.getAttribute("aria-valuetext")).toBe("20 px");
    expect(slider("glass-opacity")?.getAttribute("aria-valuetext")).toBe("60%");
    expect(slider("glass-terminal-opacity")?.getAttribute("aria-valuetext")).toBe("85%");
    expect([slider("glass-frost")?.getAttribute("aria-valuemin"), slider("glass-frost")?.getAttribute("aria-valuemax")]).toEqual(["0", "40"]);
    expect([slider("glass-opacity")?.getAttribute("aria-valuemin"), slider("glass-opacity")?.getAttribute("aria-valuemax")]).toEqual(["0.55", "1"]);
    expect([slider("glass-terminal-opacity")?.getAttribute("aria-valuemin"), slider("glass-terminal-opacity")?.getAttribute("aria-valuemax")]).toEqual(["0.5", "1"]);
    // The hint says what the slider does, in one fragment.
    expect(content.querySelector('[data-setting="glass-opacity"]')?.textContent).toContain("How much of the picture shows through the panes");
    // Still there for a picture, and for a setting that was saved: the sliders read the store.
    await act(async () => groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "bg-1.png", frost: 0, opacity: 1, terminalOpacity: 0.5 } }));
    content = await show("themes");
    expect(slider("glass-frost")?.getAttribute("aria-valuetext")).toBe("0 px");
    expect(slider("glass-opacity")?.getAttribute("aria-valuetext")).toBe("100%");
    expect(slider("glass-terminal-opacity")?.getAttribute("aria-valuetext")).toBe("50%");
    // Calm: the same setting reads at its floor.
    themeStore.setState({ choice: "calm" });
    content = await show("themes");
    expect(slider("glass-terminal-opacity")?.getAttribute("aria-valuetext")).toBe("85%");
    expect(slider("glass-terminal-opacity")?.getAttribute("aria-valuemin")).toBe("0.85");
    await act(async () => groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS }));
    themeStore.setState({ choice: "expressive" });
  });

  it("moves the panes as a slider is moved and saves them when the move ends", async () => {
    themeStore.setState({ choice: "expressive" });
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null });
    const content = await show("themes");
    const thumb = (setting: string) => content.querySelector<HTMLElement>(`[data-setting="${setting}"] [role="slider"]`)!;
    const press = async (setting: string, key: string) => {
      await act(async () => {
        thumb(setting).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
    };
    await press("glass-frost", "ArrowRight");
    await press("glass-opacity", "ArrowLeft");
    await press("glass-terminal-opacity", "ArrowLeft");
    // One step of each: a pixel, five points of tint, five points of the terminal's.
    expect(groundStore.getState().settings).toMatchObject({ frost: 21, opacity: 0.55, terminalOpacity: 0.8 });
    expect(thumb("glass-frost").getAttribute("aria-valuetext")).toBe("21 px");
    expect(thumb("glass-opacity").getAttribute("aria-valuetext")).toBe("55%");
    expect(saved.some((s) => s.key === "ui.ground" && (s.value as { frost: number }).frost === 21)).toBe(true);
    themeStore.setState({ choice: "expressive" });
    groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS });
  });
});

describe("Agents", () => {
  it("keeps the Fleets' tool under Advanced, a list that shows the one in use", async () => {
    const content = await show("agents");
    const row = content.querySelector<HTMLElement>("[data-advanced] [data-fleet-agent]")!;
    expect(row.textContent).toContain("Fleets run on");
    const trigger = row.querySelector<HTMLElement>('[role="combobox"]')!;
    expect(trigger.textContent).toBe("Claude");
    await act(async () => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.slice(0, 3).map((option) => option.textContent)).toEqual(["Claude", "Codex", "Gemini · Not installed"]);
    expect(options[2].getAttribute("aria-disabled")).toBe("true");
    await act(async () => options[1].click());
    expect(fleetAgentStore.getState().agent).toBe("codex");
    expect(saved).toContainEqual({ key: "fleet.agent", value: "codex" });
    fleetAgentStore.setState({ agent: null });
  });

  it("folds Advanced until it is asked for, and unfolds it for a link to a row in it", async () => {
    const content = await show("agents");
    const toggle = content.querySelector<HTMLButtonElement>("[data-advanced] button[aria-expanded]")!;
    const body = () => document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(toggle.textContent).toBe("Advanced");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(body().hidden).toBe(true);
    await act(async () => openSettingsAt("agents", "[data-fleet-agent]"));
    await vi.waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(body().hidden).toBe(false);
  });

  it("lists the tools on this PC, each with what is its alone", async () => {
    const content = await show("agents");
    const tool = (id: string) => content.querySelector<HTMLElement>(`[data-advanced] [data-tool="${id}"]`)!;
    await vi.waitFor(() => expect(tool("claude").textContent).toContain("Installed"));
    expect(tool("claude").textContent).toContain("Claude accounts");
    expect(tool("gemini").textContent).toContain("Not installed");
    expect(tool("gemini").querySelector("[data-tool-models]")).toBeNull();
    expect(tool("codex").querySelector("[data-tool-models]")!.textContent).toContain("Off: it follows the models above");
    expect(content.querySelector('[data-tool="shell"]')).toBeNull();
  });

  it("gives a tool its own models with a switch, and follows again with an Undo", async () => {
    const content = await show("agents");
    const models = () => content.querySelector<HTMLElement>('[data-tool-models="codex"]')!;
    const box = () => models().querySelector<HTMLElement>('[role="switch"]')!;
    await vi.waitFor(() => expect(models()).not.toBeNull());
    await act(async () => box().click());
    expect(models().textContent).toContain("Chosen below, for this tool alone");
    expect(models().querySelectorAll("[data-level]")).toHaveLength(4);
    const own = modelRouterStore.getState().levels.codex;
    const done = vi.spyOn(toast, "success");
    await act(async () => box().click());
    expect(modelRouterStore.getState().levels).toEqual({});
    expect(done.mock.calls[0][0]).toBe("Codex follows the models above");
    await act(async () => (done.mock.calls[0][1] as unknown as { action: { onClick: () => void } }).action.onClick());
    expect(modelRouterStore.getState().levels.codex).toEqual(own);
    done.mockRestore();
  });

  it("points from New agents run on to the repo's default presets, in the Library's Presets (NAV-02)", async () => {
    const content = await show("agents");
    const pointer = content.querySelector<HTMLElement>('[data-setting="default-preset-pointer"]')!;
    expect(pointer.textContent).toBe("The preset new agents start from is set per project in Library › Presets");
    // Under the Default agent's row.
    expect(content.querySelector('[data-setting="default-agent"]')!.nextElementSibling).toBe(pointer);
    await act(async () => pointer.querySelector("button")!.click());
    await vi.waitFor(() => expect(libraryPageStore.getState()).toEqual({ open: true, section: "presets" }));
    expect(settingsPageStore.getState().open).toBe(false);
    closeLibrary();
  });

  it("turns the model router off from its row, saved", async () => {
    const content = await show("agents");
    const box = content.querySelector<HTMLElement>('[data-setting="model-router"] [role="switch"]')!;
    expect(box.getAttribute("aria-checked")).toBe("true");
    await act(async () => box.click());
    expect(modelRouterStore.getState().on).toBe(false);
    expect(saved).toEqual([{ key: "agents.modelRouter", value: false }]);
  });

  it("points from the models to where routing is steered in words: the Memory tab's instructions, in a project", async () => {
    // With no project open there is no Memory tab: the row says so, and its button rests.
    const { view, activeId } = projectsStore.getState();
    projectsStore.setState({ view: "home", activeId: null });
    const row = () => document.querySelector<HTMLElement>('[data-section-content="agents"] [data-setting="routing-guidance"]')!;
    await show("agents");
    expect(row().textContent).toContain("Guidance in words");
    expect(row().textContent).toContain("Open a project to write it");
    expect(row().querySelector("button")!.disabled).toBe(true);
    const openNotes = vi.fn(async () => "n1");
    workspacesStore.setState({ openNotes } as never);
    memoryStore.setState({ view: "notes" });
    await act(async () => projectsStore.setState({ view: "project", activeId: "p1" }));
    expect(row().textContent).toContain("agents read it before they hand work out");
    await act(async () => row().querySelector("button")!.click());
    expect(memoryStore.getState().view).toBe("instructions");
    expect(openNotes).toHaveBeenCalled();
    projectsStore.setState({ view, activeId });
  });

  it("starts new agents on \"the one you launched last\" until a CLI is fixed, and lists the CLIs with the missing ones greyed and saying why", async () => {
    const content = await show("agents");
    const row = content.querySelector<HTMLElement>('[data-setting="default-agent"]')!;
    expect(row.textContent).toContain("New agents run on");
    expect(row.querySelector('[role="combobox"]')!.textContent).toBe("The one you started last");
    await act(async () => void row.querySelector('[role="combobox"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual([
      "The one you started last",
      "Claude",
      "Codex",
      "Gemini · Not installed",
      "Qwen Code · Not installed",
      "Cursor (legacy CLI) · Not installed",
      "Grok Build · Not installed",
      "OpenCode · Not installed",
      "Aider · Not installed",
    ]);
    expect(options.find((option) => option.textContent?.startsWith("Gemini"))!.getAttribute("aria-disabled")).toBe("true");
    await act(async () => options.find((option) => option.textContent === "Codex")!.click());
    expect(defaultAgentStore.getState().choice).toBe("codex");
    expect(saved).toContainEqual({ key: "agent.default", value: "codex" });
  });

  it("takes the number of sub-agents at once from its list", async () => {
    const content = await show("agents");
    const trigger = content.querySelector<HTMLElement>('[data-setting="max-spawned"] [role="combobox"]')!;
    await act(async () => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["2", "4", "6", "8", "12"]);
    await act(async () => options.find((option) => option.textContent === "12")!.click());
    expect(subagentSettingsStore.getState().maxSpawned).toBe(12);
  });

  it("turns the agents' low priority off with its box, and says when a change waits for the next start", async () => {
    const content = await show("agents");
    const row = () => content.querySelector<HTMLElement>('[data-setting="low-priority"]')!;
    expect(row().textContent).toContain(messages(settingsMessages).hints.lowPriority);
    await act(async () => row().querySelector<HTMLElement>('[role="switch"]')!.click());
    expect(subagentSettingsStore.getState().lowPriority).toBe(false);
    expect(saved).toContainEqual({ key: "agents.lowPriority", value: false });
    await act(async () => subagentSettingsStore.setState({ lowPriorityLive: false }));
    expect(row().textContent).toContain(messages(settingsMessages).hints.lowPriorityNextStart);
  });
});

describe("Models by level, inline under the model router", () => {
  const own = { agent: "codex" };
  /** Codex with models of its own, its rows under Advanced. */
  const codexOwn = () => act(async () => modelRouterStore.setState({ levels: { codex: { faible: own, moyen: own, eleve: own, extreme: own } } as never }));
  const field = (level: string) => document.querySelector<HTMLInputElement>(`[data-tool-models="codex"] [data-level="${level}"] input[data-cli="codex"]`)!;
  const note = () => document.querySelector("[data-ladder-note]")?.textContent;
  const NOTE = "Every tool follows these. The defaults are Haiku, Sonnet, Opus, Fable";

  /** Types `text` into a field as React reads it, then leaves the field: what saves it. */
  async function typeAndLeave(input: HTMLInputElement, text: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
  }

  it("shows one ladder, a row per level saying what work it is, at its defaults, and no tool to switch to", async () => {
    await show("agents");
    const rows = [...document.querySelectorAll<HTMLElement>("[data-model-levels] [data-level]")].map((row) => row.textContent);
    expect(rows).toEqual([
      "LowLookups and mechanical changesHaiku 5.5",
      "MediumMost workSonnet 5.6",
      "HighHard design and debuggingOpus 5.6",
      "ExtremeOnly the hardest problemsFable 5.2",
    ]);
    // No table, and nothing to type on Claude: its models are listed.
    expect(document.querySelector("[data-model-levels] table")).toBeNull();
    expect(document.querySelector("[data-model-levels] input")).toBeNull();
    expect(document.querySelector("[data-model-levels] [data-ladder-cli]")).toBeNull();
    expect(note()).toBe(NOTE);
    await codexOwn();
    expect(field("faible").value).toBe("");
    expect(field("faible").placeholder).toBe("Its own");
    expect(field("faible").getAttribute("aria-label")).toBe("Codex model for the low level");
  });

  it("offers Claude's models only where Claude is the only tool", async () => {
    await show("agents");
    await act(async () => agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: id === "claude" })) as never, loaded: true }));
    const pick = document.querySelector<HTMLElement>('[data-model-levels] [data-level="faible"] [role="combobox"]')!;
    await act(async () => void pick.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect([...document.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent)).toEqual(["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2"]);
  });

  it("lists every tool's models in one list, and saves the one picked", async () => {
    mockIPC((cmd, args) => {
      if (cmd === "set_setting") saved.push(args as { key: string; value: unknown });
      if (cmd === "list_agents") return agentsFound;
      if (cmd === "agent_models") return [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: [], defaultEffort: null }];
      return cmd === "get_setting" ? null : cmd === "list_shells" ? [] : undefined;
    });
    // The lists are read where the CLI's terminals would start: the project's folder.
    projectsStore.setState({ projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p1" });
    try {
      await show("agents");
      await codexOwn();
      const pick = () => document.querySelector<HTMLElement>('[data-tool-models="codex"] [data-level="eleve"] [role="combobox"][data-cli="codex"]');
      await vi.waitFor(() => expect(pick()).not.toBeNull());
      await vi.waitFor(() => expect(document.querySelector('[data-tool-models="codex"] [data-level="eleve"] input')).toBeNull());
      expect(pick()!.textContent).toBe("Codex's default");
      expect(pick()!.getAttribute("aria-label")).toBe("Codex's model for the high level");
      await act(async () => void pick()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      // One flat list, no tool heading: Claude's four, then Codex's default and its list.
      expect(document.querySelector('[data-slot="select-label"]')).toBeNull();
      const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      expect(options.map((option) => option.textContent)).toEqual(["Haiku 5.5", "Sonnet 5.6", "Opus 5.6", "Fable 5.2", "Codex's default", "GPT-6-Sol"]);
      await act(async () => options[5].click());
      expect(modelRouterStore.getState().levels.codex?.eleve).toEqual({ agent: "codex", model: "gpt-6-sol" });
      expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { codex: { faible: own, moyen: own, eleve: "gpt-6-sol", extreme: own } } });
      expect(pick()!.textContent).toBe("GPT-6-Sol");
    } finally {
      projectsStore.setState({ projects: [], activeId: null });
    }
  });

  it("on a model proxy, offers its models, says which tool runs one that two can, and which it does not have", async () => {
    const PROXY = ["claude-sonnet-5-6", "gpt-6-sol"];
    mockIPC((cmd, args) => {
      if (cmd === "set_setting") saved.push(args as { key: string; value: unknown });
      if (cmd === "list_agents") return agentsFound;
      if (cmd === "agent_models") return [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: [], defaultEffort: null }];
      return cmd === "get_setting" ? null : cmd === "list_shells" ? [] : undefined;
    });
    projectsStore.setState({ projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p1" });
    try {
      await show("agents");
      await act(async () => agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "codex" })) as never, loaded: true }));
      await act(async () => proxyModelsStore.setState({ list: { state: "ready", names: PROXY } }));
      const pick = () => document.querySelector<HTMLElement>('[data-model-levels] [data-level="faible"] [role="combobox"]')!;
      const open = async () => {
        await act(async () => void pick().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
        return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      };
      await vi.waitFor(async () => expect((await open()).map((option) => option.textContent)).toEqual(["Sonnet 5.6", "gpt-6-sol", "Haiku 5.5, not on your proxy", "Codex's default", "GPT-6-Sol on Codex"]));
      await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')][1].click());
      expect(modelRouterStore.getState().levels.claude?.faible).toEqual({ agent: "claude", model: "gpt-6-sol" });
      expect(pick().textContent).toBe("gpt-6-sol");
      // The proxy off again: the level says why it no longer opens on it.
      await act(async () => proxyModelsStore.setState({ list: { state: "off" } }));
      expect((await open()).map((option) => option.textContent)).toContain("gpt-6-sol, needs your proxy");
    } finally {
      projectsStore.setState({ projects: [], activeId: null });
      proxyModelsStore.setState(proxyModelsStore.getInitialState());
    }
  });

  it("states the rule of a model name only once a field broke it", async () => {
    await show("agents");
    await codexOwn();
    expect(document.querySelector("[data-model-rule]")).toBeNull();
    await typeAndLeave(field("moyen"), "gpt mid; rm");
    expect(document.querySelector("[data-model-rule]")?.textContent).toContain("never a Claude model");
    expect(field("moyen").getAttribute("aria-describedby")).toBe(document.querySelector("[data-model-rule]")!.id);
    await typeAndLeave(field("moyen"), "gpt-mid");
    expect(document.querySelector("[data-model-rule]")).toBeNull();
  });

  it("saves a typed model when its field is left, and refuses one its command line would not take", async () => {
    await show("agents");
    await codexOwn();
    // The rule of a name is said where it was broken, not under every ladder.
    const rows = () => document.querySelector('[data-tool-models="codex"]')!;
    expect(rows().textContent).not.toContain("Not a model name");
    expect(field("eleve").getAttribute("aria-describedby")).toBeNull();
    await typeAndLeave(field("eleve"), " gpt-big ");
    expect(modelRouterStore.getState().levels.codex?.eleve).toEqual({ agent: "codex", model: "gpt-big" });
    expect(field("eleve").value).toBe("gpt-big");
    expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { codex: { faible: own, moyen: own, eleve: "gpt-big", extreme: own } } });
    await typeAndLeave(field("moyen"), "gpt mid; rm");
    expect(field("moyen").getAttribute("aria-invalid")).toBe("true");
    // Not by its colour alone: the error's octagon stands in the field, and leaves with the refusal.
    expect(field("moyen").parentElement?.querySelector("[data-refused]")).not.toBeNull();
    expect(field("eleve").parentElement?.querySelector("[data-refused]")).toBeNull();
    // And in words, spoken: a line under the rows names the field.
    expect([...rows().querySelectorAll("[role='alert']")].map((line) => line.textContent)).toEqual([
      "Could not keep Codex's model for the medium level",
    ]);
    expect(rows().textContent).toContain("Not a model name: letters, digits and - . _ / : @ [ ], 128 at most");
    expect(modelRouterStore.getState().levels.codex?.moyen).toEqual(own);
    await typeAndLeave(field("moyen"), "gpt-mid");
    expect(field("moyen").hasAttribute("aria-invalid")).toBe(false);
    expect(field("moyen").parentElement?.querySelector("[data-refused]")).toBeNull();
    expect(rows().querySelector("[role='alert']")).toBeNull();
    await typeAndLeave(field("moyen"), "");
    await typeAndLeave(field("eleve"), "");
    expect(modelRouterStore.getState().levels).toEqual({ codex: { faible: own, moyen: own, eleve: own, extreme: own } });
  });

  /** Opens a level's list and clicks the option whose words are `text`, in the group of `agent` when given. */
  async function choose(level: string, text: string, agent?: string) {
    const pick = document.querySelector<HTMLElement>(`[data-model-levels] [data-level="${level}"] [role="combobox"]`)!;
    await act(async () => void pick.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const scope = agent ? document.querySelector(`[data-slot="select-group"][data-agent="${agent}"]`)! : document;
    const option = [...scope.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent === text)!;
    await act(async () => option.click());
  }
  const shown = (level: string) => document.querySelector<HTMLElement>(`[data-model-levels] [data-level="${level}"] [role="combobox"]`)!.textContent;

  it("sets Claude's own ladder: a model of its own is saved, its default stores nothing", async () => {
    await show("agents");
    await choose("faible", "Sonnet 5.6");
    expect(modelRouterStore.getState().levels).toEqual({ claude: { faible: { agent: "claude", model: "claude-sonnet-5-6" } } });
    expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { claude: { faible: "claude-sonnet-5-6" } } });
    expect(shown("faible")).toBe("Sonnet 5.6");
    await choose("faible", "Haiku 5.5");
    expect(modelRouterStore.getState().levels).toEqual({});
    expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: {} });
  });

  it("sends a level to another agent: Claude's extreme to Codex's model, then to Gemini with its model typed", async () => {
    mockIPC((cmd, args) => {
      if (cmd === "set_setting") saved.push(args as { key: string; value: unknown });
      if (cmd === "list_agents") return AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "codex" || id === "gemini" }));
      if (cmd === "agent_models") return (args as { agent: string }).agent === "codex" ? [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: [], defaultEffort: null }] : [];
      return cmd === "get_setting" ? null : cmd === "list_shells" ? [] : undefined;
    });
    projectsStore.setState({ projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p1" });
    try {
      await show("agents");
      await act(async () => agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: id === "claude" || id === "codex" || id === "gemini" })) as never, loaded: true }));
      await vi.waitFor(async () => {
        await act(async () => void document.querySelector<HTMLElement>('[data-model-levels] [data-level="extreme"] [role="combobox"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
        expect([...document.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent)).toContain("GPT-6-Sol");
      });
      await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      await choose("extreme", "GPT-6-Sol", "codex");
      expect(modelRouterStore.getState().levels).toEqual({ claude: { extreme: { agent: "codex", model: "gpt-6-sol" } } });
      expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { claude: { extreme: { agent: "codex", model: "gpt-6-sol" } } } });
      expect(shown("extreme")).toBe("GPT-6-Sol");
      // Gemini lists none: picked by its name, its model typed under the list.
      await choose("extreme", "Gemini's default", "gemini");
      expect(modelRouterStore.getState().levels).toEqual({ claude: { extreme: { agent: "gemini" } } });
      expect(shown("extreme")).toBe("Gemini's default");
      const gemini = document.querySelector<HTMLInputElement>('[data-model-levels] [data-level="extreme"] input[data-cli="gemini"]')!;
      expect(gemini.getAttribute("aria-label")).toBe("Gemini model for the extreme level");
      await typeAndLeave(gemini, "gemini-x");
      expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { claude: { extreme: { agent: "gemini", model: "gemini-x" } } } });
      expect(shown("extreme")).toBe("gemini-x");
      // A Claude name is never another CLI's model.
      await typeAndLeave(gemini, "opus");
      expect(gemini.getAttribute("aria-invalid")).toBe("true");
      expect([...document.querySelectorAll("[data-model-levels] [role='alert']")].map((line) => line.textContent)).toEqual(["Could not keep Gemini's model for the extreme level"]);
    } finally {
      projectsStore.setState({ projects: [], activeId: null });
    }
  });

  it("keeps a choice that is no longer available in view, marked: an agent not installed, a model no longer listed", async () => {
    mockIPC((cmd, args) => {
      if (cmd === "set_setting") saved.push(args as { key: string; value: unknown });
      if (cmd === "list_agents") return agentsFound;
      if (cmd === "agent_models") return [{ id: "gpt-6-sol", label: "GPT-6-Sol", efforts: [], defaultEffort: null }];
      return cmd === "get_setting" ? null : cmd === "list_shells" ? [] : undefined;
    });
    projectsStore.setState({ projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }], activeId: "p1" });
    modelRouterStore.setState({ levels: readLadders({ claude: { eleve: { agent: "gemini", model: "gemini-x" }, extreme: { agent: "codex", model: "gpt-old" } } }) });
    try {
      await show("agents");
      await act(async () => agentsStore.setState({ agents: agentsFound as never, loaded: true }));
      // Gemini is not on this PC: its model stays in the list while a level names it, marked.
      expect(shown("eleve")).toBe("gemini-x");
      await vi.waitFor(() => expect(shown("extreme")).toBe("gpt-old"));
      await act(async () => void document.querySelector<HTMLElement>('[data-model-levels] [data-level="extreme"] [role="combobox"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await vi.waitFor(() => expect([...document.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent)).toContain("gpt-old, no longer listed"));
      await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      await act(async () => void document.querySelector<HTMLElement>('[data-model-levels] [data-level="eleve"] [role="combobox"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await vi.waitFor(() => expect([...document.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => option.textContent)).toContain("gemini-x, Gemini not installed"));
    } finally {
      projectsStore.setState({ projects: [], activeId: null });
    }
  });

  it("says so while the global router is off", async () => {
    modelRouterStore.setState({ on: false });
    const content = await show("agents");
    expect(content.querySelector("[data-router-off]")?.textContent).toContain("The model router is off");
    modelRouterStore.setState({ on: true });
    expect((await show("agents")).querySelector("[data-router-off]")).toBeNull();
  });
});

describe("Updates", () => {
  it("says which version this is, beside Check now, where a person looks for updates (STATE-03)", async () => {
    mockIPC((cmd) => (cmd === "plugin:app|version" ? "0.7.0" : cmd === "get_setting" ? null : cmd === "list_agents" || cmd === "list_shells" ? [] : undefined));
    const content = await show("general");
    const row = () => content.querySelector<HTMLElement>('[data-setting="app-version"]')!;
    await vi.waitFor(() => expect(row().textContent).toContain("dummyPlane 0.7.0"));
    expect(row().querySelector("button")?.textContent).toContain("Check now");
    // A newer version found by the last check is said under it.
    expect(row().textContent).toContain("No newer version found yet");
    await act(async () => updatesStore.setState({ available: { version: "0.8.0", notes: "" } }));
    expect(row().textContent).toContain("Version 0.8.0 is available");
    await act(async () => updatesStore.setState({ available: null }));
  });
});

describe("Alerts", () => {
  it("turns an alert off from its row: the whole row is the box's label", async () => {
    const content = await show("general");
    const label = content.querySelector<HTMLElement>('[data-setting="finish-alerts"] label')!;
    await act(async () => label.click());
    expect(finishAlertsStore.getState().enabled).toBe(false);
  });
});

describe("Canvas", () => {
  it("lists every Arrange layout, the current one chosen, and takes the one picked", async () => {
    const content = await show("general");
    const trigger = content.querySelector<HTMLElement>('[data-setting="arrange-layout"] [role="combobox"]')!;
    await act(async () => void trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["Grid", "One row", "One column", "2 columns", "3 columns", "4 columns", "Tree"]);
    expect(options).toHaveLength(ARRANGE_LAYOUTS.length);
    expect(options[0].getAttribute("aria-selected")).toBe("true");
    await act(async () => options.find((option) => option.textContent === "Tree")!.click());
    expect(arrangeLayoutStore.getState().layout).toBe("tree");
  });

  it("holds no scene files: they act on one canvas, which may not be on screen under Settings", async () => {
    const content = await show("general");
    expect(content.textContent).not.toMatch(/Export the workspace|Import a workspace|Export as image/);
    // The Canvas group holds settings alone: no button that acts.
    const group = content.querySelector('[data-setting="auto-arrange"]')!.closest("[data-settings-group]")!;
    expect(group.querySelector("h4")?.textContent).toBe("Canvas");
    expect(group.querySelectorAll("button:not([role])")).toHaveLength(0);
  });
});

it("stands under the title bar and spans the window when it opens over the home screen, which has no tab strip nor rail (audit 3 F-69)", async () => {
  await act(async () => openSettings("general"));
  // In a project it starts under the bar, beside the rail.
  expect(document.querySelector<HTMLElement>("[data-settings-page]")!.style.top).toBe(`${LANE_TOP}px`);
  await act(async () => root.render(<SettingsHost home />));
  const page = document.querySelector<HTMLElement>("[data-settings-page]")!;
  expect(page.style.top).toBe(`${LANE_TOP}px`);
  expect(page.style.right).toBe("12px");
});

it("gives a section's panel no tab stop of its own: Tab goes from the list to its first control (A11Y-01)", async () => {
  const content = await show("general");
  expect(content.getAttribute("tabindex")).toBe("-1");
  expect(content.className).not.toContain("focus-visible:ring");
});

it("opens the shortcuts window from Help's row", async () => {
  const content = await show("general");
  await act(async () => content.querySelector<HTMLButtonElement>('[data-setting="keyboard-shortcuts"] button')!.click());
  expect(shortcutsWindowStore.getState().open).toBe(true);
});

it("offers no way to remove the chat engine", async () => {
  const content = await show("general");
  expect(content.textContent).not.toContain("Chat engine");
  expect(content.querySelector('[data-setting="chat-engine"]')).toBeNull();
});
