// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createBlankPreset, createPresetFromTemplate } from "./createPreset";
import { agentPresetsMessages } from "./messages";
import { agentPresetsStore } from "./store";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import { presetPurpose, presetsKey, type AgentPreset } from "./types";

/** The presets a template or a blank start makes: the template's line becomes the preset's description. */

const PROJECT = "proj1";
let db: Map<string, unknown>;

const playwright: AgentPresetTemplate = {
  id: "playwright",
  description: () => "Drives a browser to check a page",
  preset: { name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" },
};

beforeEach(() => {
  db = new Map();
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return db.get(a.key as string) ?? null;
    if (cmd === "set_setting") {
      db.set(a.key as string, structuredClone(a.value));
      return null;
    }
    return null;
  });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
});
afterEach(() => clearMocks());

const savedPresets = () => (db.get(presetsKey(PROJECT)) as { presets: AgentPreset[] }).presets;

describe("createPresetFromTemplate", () => {
  it("gives the preset the template's line as its description, and saves it", async () => {
    const made = await createPresetFromTemplate(PROJECT, playwright);
    expect(made.description).toBe("Drives a browser to check a page");
    expect(made).toMatchObject({ name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" });
    expect(savedPresets()).toEqual([made]);
    // What the lists show for it is that line, not the instructions' first one.
    expect(presetPurpose(made)).toBe("Drives a browser to check a page");
  });

  it("reads the line from the messages, as the template does for its dialog", async () => {
    const reviewer = AGENT_PRESET_TEMPLATES[0];
    const made = await createPresetFromTemplate(PROJECT, reviewer);
    expect(made.description).toBe(reviewer.description(agentPresetsMessages));
    expect(made.description).toBeTruthy();
  });

  it("lets a template's own preset.description win over its line", async () => {
    const own: AgentPresetTemplate = { ...playwright, preset: { ...playwright.preset, description: "Its own words" } };
    const made = await createPresetFromTemplate(PROJECT, own);
    expect(made.description).toBe("Its own words");
  });

  it("keeps no description key when the template's line is empty", async () => {
    const mute: AgentPresetTemplate = { ...playwright, description: () => "" };
    const made = await createPresetFromTemplate(PROJECT, mute);
    expect("description" in made).toBe(false);
    expect(presetPurpose(made)).toBe("Shoot each page");
  });

  it("collapses a line that runs over two, as the store reads every description", async () => {
    const wrapped: AgentPresetTemplate = { ...playwright, description: () => "Drives a browser\n  to check a page" };
    expect((await createPresetFromTemplate(PROJECT, wrapped)).description).toBe("Drives a browser to check a page");
  });

  it("adds it under a free name when its own is taken, the description kept", async () => {
    await createPresetFromTemplate(PROJECT, playwright);
    const second = await createPresetFromTemplate(PROJECT, playwright);
    expect(second.name).toBe("Playwright (2)");
    expect(second.description).toBe("Drives a browser to check a page");
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Playwright", "Playwright (2)"]);
  });

  it("gives every template of the registry a description", async () => {
    for (const template of AGENT_PRESET_TEMPLATES) {
      const made = await createPresetFromTemplate(PROJECT, template);
      expect(made.description, template.id).toBeTruthy();
    }
  });
});

describe("createBlankPreset", () => {
  it("makes a preset with no description key, under a free name", async () => {
    const first = (await createBlankPreset(PROJECT))!;
    const second = (await createBlankPreset(PROJECT))!;
    expect([first.name, second.name]).toEqual(["New preset", "New preset (2)"]);
    expect("description" in first).toBe(false);
  });
});
