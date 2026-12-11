// @vitest-environment happy-dom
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
import { subagentSettingsStore } from "@/app/subagentSettings";
import { themeStore } from "@/app/theme";
import { updatesStore } from "@/app/updates";
import { fleetAgentStore } from "@/fleet/fleetAgent";
import { SettingsHost } from "./SettingsPage";
import { openSettings, settingsPageStore } from "./settingsStore";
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
  subagentSettingsStore.setState({ terminals: true, maxSpawned: 6, stopFinished: true });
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

it("holds every setting the gear menu offered, each in its section", async () => {
  const expected: Record<string, string[]> = {
    // General holds what five sections held: the theme, the alerts, the canvas's layout, the updates and help.
    general: [
      "Calm and Playful",
      "Electric and Energetic",
      "Dark and Expressive",
      "Windows notifications",
      "Go to agents that ask",
      "Alert when an agent finishes",
      "Auto-arrange",
      "Arrange layout",
      "Check automatically",
      "Check now",
      "Troubleshooting…",
      "Open the logs folder",
    ],
    agents: ["Change…", "Sub-agents as terminals", "Stop finished agents", "Model router"],
  };
  for (const [section, wanted] of Object.entries(expected)) {
    const text = (await show(section as SettingsSectionId)).textContent ?? "";
    for (const name of wanted) expect(text, `${section}: ${name}`).toContain(name);
  }
  // A list to choose from, not a submenu: Sub-agents at once and Arrange layout.
  expect((await show("agents")).querySelector('[data-setting="max-spawned"] [role="combobox"]')?.textContent).toBe("6");
  expect((await show("general")).querySelector('[data-setting="arrange-layout"] [role="combobox"]')?.textContent).toBe("Grid");
});

describe("Appearance", () => {
  it("offers the three palettes as one choice, the current one marked", async () => {
    themeStore.setState({ choice: "electric" });
    const content = await show("general");
    const options = [...content.querySelectorAll<HTMLElement>("[data-palette-choice]")];
    expect(options.map((option) => option.getAttribute("aria-label"))).toEqual(["Calm and Playful", "Electric and Energetic", "Dark and Expressive"]);
    expect(options.map((option) => option.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(names(content)).not.toContain(undefined);
  });
});

describe("Agents", () => {
  it("names its Fleet button as the gear's row was", async () => {
    fleetAgentStore.setState({ agent: "claude" });
    const content = await show("agents");
    expect(content.querySelector('[data-fleet-agent] button')?.getAttribute("aria-label")).toBe("Fleet agent: Claude…");
  });

  it("points from the Default agent to the repo's default presets, in Agent presets (NAV-02)", async () => {
    const content = await show("agents");
    const pointer = content.querySelector<HTMLElement>('[data-setting="default-preset-pointer"]')!;
    expect(pointer.textContent).toBe("The preset new terminals start from is set per repo in Agent presets");
    // Under the Default agent's row.
    expect(content.querySelector('[data-setting="default-agent"]')!.nextElementSibling).toBe(pointer);
    await act(async () => pointer.querySelector("button")!.click());
    await vi.waitFor(() => expect(settingsPageStore.getState().section).toBe("agent-presets"));
  });

  it("turns the model router off from its row, saved", async () => {
    const content = await show("agents");
    const box = content.querySelector<HTMLElement>('[data-setting="model-router"] [role="checkbox"]')!;
    expect(box.getAttribute("aria-checked")).toBe("true");
    await act(async () => box.click());
    expect(modelRouterStore.getState().on).toBe(false);
    expect(saved).toEqual([{ key: "agents.modelRouter", value: false }]);
  });

  it("opens with the Default agent, \"the one you launched last\" until a CLI is fixed, and lists the CLIs with the missing ones greyed and saying why", async () => {
    const content = await show("agents");
    const row = content.querySelector<HTMLElement>('[data-setting="default-agent"]')!;
    expect(content.querySelector("section, [data-group]")?.textContent ?? content.textContent).toContain("Default agent");
    expect(row.querySelector('[role="combobox"]')!.textContent).toBe("The one you launched last");
    await act(async () => void row.querySelector('[role="combobox"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual([
      "The one you launched last",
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
});

describe("Models by level, inline under the model router", () => {
  const field = (level: string) => document.querySelector<HTMLInputElement>(`[data-model-levels] tr[data-level="${level}"] input[data-cli="codex"]`)!;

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

  it("shows Claude's levels and a Codex field per level, empty until the user writes one", async () => {
    await show("agents");
    const rows = [...document.querySelectorAll<HTMLElement>("[data-model-levels] tr[data-level]")].map((row) => row.textContent);
    expect(rows).toEqual(["LowHaiku 5.5", "MediumSonnet 5.5", "HighOpus 5.5", "ExtremeFable 5.2"]);
    expect(field("faible").value).toBe("");
    expect(field("faible").placeholder).toBe("Its own");
    expect(field("faible").getAttribute("aria-label")).toBe("Codex model for the low level");
  });

  it("has a column for each installed CLI that takes a model, and none for one that is not on this PC", async () => {
    await show("agents");
    const heads = () => [...document.querySelectorAll("[data-model-levels] thead th")].map((th) => th.textContent);
    expect(heads()).toEqual(["Level", "Claude", "Codex"]);
    expect(document.querySelector('[data-model-levels] input[data-cli="gemini"]')).toBeNull();
    // Gemini found on the PATH: its column joins, with a field per level.
    await act(async () => agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: id !== "qwen" && id !== "cursor" && id !== "grok" && id !== "opencode" && id !== "aider" && id !== "ollama" })) as never, loaded: true }));
    expect(heads()).toEqual(["Level", "Claude", "Codex", "Gemini"]);
    expect(document.querySelectorAll('[data-model-levels] input[data-cli="gemini"]')).toHaveLength(4);
  });

  it("states the rule of a model name only once a field broke it", async () => {
    await show("agents");
    expect(document.querySelector("[data-model-rule]")).toBeNull();
    await typeAndLeave(field("moyen"), "gpt mid; rm");
    expect(document.querySelector("[data-model-rule]")?.textContent).toContain("never a Claude model");
    expect(field("moyen").getAttribute("aria-describedby")).toBe(document.querySelector("[data-model-rule]")!.id);
    await typeAndLeave(field("moyen"), "gpt-mid");
    expect(document.querySelector("[data-model-rule]")).toBeNull();
  });

  it("saves a model when its field is left, and refuses one its command line would not take", async () => {
    await show("agents");
    // The rule of a name is said where it was broken, not under every table.
    expect(document.querySelector("[data-model-levels]")!.textContent).not.toContain("Not a model name");
    expect(field("eleve").getAttribute("aria-describedby")).toBeNull();
    await typeAndLeave(field("eleve"), " gpt-big ");
    expect(modelRouterStore.getState().levels).toEqual({ codex: { eleve: "gpt-big" } });
    expect(field("eleve").value).toBe("gpt-big");
    expect(saved[saved.length - 1]).toEqual({ key: "agents.modelRouterLevels", value: { codex: { eleve: "gpt-big" } } });
    await typeAndLeave(field("moyen"), "gpt mid; rm");
    expect(field("moyen").getAttribute("aria-invalid")).toBe("true");
    // Not by its colour alone: the error's octagon stands in the field, and leaves with the refusal.
    expect(field("moyen").parentElement?.querySelector("[data-refused]")).not.toBeNull();
    expect(field("eleve").parentElement?.querySelector("[data-refused]")).toBeNull();
    // And in words, spoken: a line under the table names the field.
    expect([...document.querySelectorAll("[data-model-levels] [role='alert']")].map((line) => line.textContent)).toEqual([
      "Could not keep Codex's model for the medium level",
    ]);
    expect(document.querySelector("[data-model-levels]")!.textContent).toContain("Not a model name: letters, digits and - . _ [ ], 64 at most");
    expect(modelRouterStore.getState().levels).toEqual({ codex: { eleve: "gpt-big" } });
    await typeAndLeave(field("moyen"), "gpt-mid");
    expect(field("moyen").hasAttribute("aria-invalid")).toBe(false);
    expect(field("moyen").parentElement?.querySelector("[data-refused]")).toBeNull();
    expect(document.querySelector("[data-model-levels] [role='alert']")).toBeNull();
    await typeAndLeave(field("moyen"), "");
    await typeAndLeave(field("eleve"), "");
    expect(modelRouterStore.getState().levels).toEqual({});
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
  // In a project it starts under the tab strip, beside the rail.
  expect(document.querySelector<HTMLElement>("[data-settings-page]")!.style.top).toBe("84px");
  await act(async () => root.render(<SettingsHost home />));
  const page = document.querySelector<HTMLElement>("[data-settings-page]")!;
  expect(page.style.top).toBe("50px");
  expect(page.style.right).toBe("12px");
});
