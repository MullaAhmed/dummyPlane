import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_PROJECT_PRESETS, type ProjectPresets } from "../types";

// The store reads and writes through ./ipc (the database): a memory stands in for it.
const saved = vi.hoisted(() => ({ value: null as unknown, writes: [] as unknown[] }));
vi.mock("../ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ipc")>()),
  readSavedPresets: vi.fn(async () => (saved.value ?? { presets: [], defaultId: null, subagentDefaultId: null }) as ProjectPresets),
  savePresets: vi.fn(async (_projectId: string, value: ProjectPresets) => {
    saved.value = value;
    saved.writes.push(value);
  }),
}));

import { presetLaunchOf } from "../ipc";
import { createAgentPresetsStore, PresetError } from "../store";
import { isReservedServerName, readAgentPreset } from "../types";
import {
  FRONTEND_REVIEWER_INSTRUCTIONS,
  FRONTEND_REVIEWER_NAME,
  frontendReviewerTemplate,
  PLAYWRIGHT_SERVER_NAME,
  TMP_TOKEN,
} from "./frontendReviewer";

const PROJECT = "project-1";

beforeEach(() => {
  saved.value = null;
  saved.writes.length = 0;
});

describe("Frontend reviewer template", () => {
  it("is added to a repo as an ordinary preset, what the template says and nothing else", async () => {
    const store = createAgentPresetsStore();
    const preset = await store.getState().create(PROJECT, frontendReviewerTemplate);

    const { id, ...rest } = preset;
    expect(id).toMatch(/\S/);
    expect(rest).toEqual(frontendReviewerTemplate);
    expect(store.getState().list(PROJECT)).toEqual([preset]);
    expect(store.getState().byName(PROJECT, "frontend REVIEWER")?.id).toBe(id);
    // Saved once, as the repo's only preset, and never made a default by being added.
    expect(saved.writes).toHaveLength(1);
    expect(saved.value).toEqual({ ...EMPTY_PROJECT_PRESETS, presets: [preset] });
  });

  it("comes back unchanged through the stored form, whatever the store's reader drops", () => {
    const stored = { id: "p1", ...frontendReviewerTemplate };
    expect(readAgentPreset(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
  });

  it("is added to a repo once: a second add under its name is refused whatever the case", async () => {
    const store = createAgentPresetsStore();
    await store.getState().create(PROJECT, frontendReviewerTemplate);
    await expect(store.getState().create(PROJECT, frontendReviewerTemplate)).rejects.toMatchObject({ code: "nameTaken" });
    await expect(store.getState().create(PROJECT, { ...frontendReviewerTemplate, name: "  FRONTEND reviewer " })).rejects.toBeInstanceOf(PresetError);
    expect(store.getState().list(PROJECT)).toHaveLength(1);
  });

  it("is named as spawn_agent(preset) will name it", () => {
    expect(frontendReviewerTemplate.name).toBe("Frontend reviewer");
    expect(FRONTEND_REVIEWER_NAME).toBe("Frontend reviewer");
  });

  it("is Claude, on the router's model, at medium effort and with permission to work, so a loop of browser calls never asks", () => {
    expect(frontendReviewerTemplate).toMatchObject({ agent: "claude", model: null, effort: "medium", permission: "work" });
  });

  it("gets two skills and nothing else of the machine: no plugin, no installed server, no subagent", () => {
    expect(frontendReviewerTemplate.skills).toEqual(["impeccable", "design-taste-frontend"]);
    expect(frontendReviewerTemplate.plugins).toEqual([]);
    expect(frontendReviewerTemplate.mcpServers).toEqual([]);
    expect(frontendReviewerTemplate.subagents).toEqual([]);
  });

  describe("carried Playwright server", () => {
    const [playwright, ...others] = frontendReviewerTemplate.carriedMcpServers;

    it("is the only server it carries, run by npx, under a name no reserved one takes", () => {
      expect(others).toEqual([]);
      expect(playwright).toMatchObject({ name: PLAYWRIGHT_SERVER_NAME, command: "npx", env: {} });
      expect(playwright?.name).toBe("playwright");
      expect(isReservedServerName(playwright?.name ?? "")).toBe(false);
      const names = frontendReviewerTemplate.carriedMcpServers.map((server) => server.name.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
    });

    it("runs Microsoft's package headless, in memory, with its shots in a folder outside the repo", () => {
      const args = playwright?.args ?? [];
      expect(args[0]).toBe("@playwright/mcp@latest");
      expect(args).toContain("--headless");
      expect(args).toContain("--isolated");
      expect(args[args.indexOf("--output-dir") + 1]).toBe(TMP_TOKEN);
      expect(TMP_TOKEN).toBe("{tmp}");
    });

    it("reaches the launch as it is: the preset's launch takes the server, the skills and the instructions whole", async () => {
      const store = createAgentPresetsStore();
      const preset = await store.getState().create(PROJECT, frontendReviewerTemplate);
      expect(presetLaunchOf(preset)).toEqual({
        id: preset.id,
        skills: ["impeccable", "design-taste-frontend"],
        plugins: [],
        mcpServers: [],
        subagents: [],
        carriedMcpServers: frontendReviewerTemplate.carriedMcpServers,
        instructions: FRONTEND_REVIEWER_INSTRUCTIONS,
      });
    });
  });

  describe("instructions", () => {
    const text = FRONTEND_REVIEWER_INSTRUCTIONS;

    it("stay short: they go into the system prompt of every session of the preset", () => {
      expect(text.length).toBeGreaterThan(2_000);
      expect(text.length).toBeLessThan(9_000);
    });

    it("name the three sizes and the loop's tools: the browser, message_agent, show_output, report", () => {
      for (const needle of ["1440x900", "1024x768", "390x844", "message_agent", "show_output", "report", "linked_agents", "output_guide", "mcp__playwright__browser_<name>", "take_screenshot", "snapshot", "console_messages", "emulate_media", "browser_resize"]) {
        expect(text).toContain(needle);
      }
    });

    it("show the shots as Images in a Table of size by theme, by the Image component's rules", () => {
      for (const needle of [
        'Stack([Image(alt, path), Tag("Pass", "success")], "column", "s")',
        "Table of size rows by theme columns",
        "alt comes first and is required",
        "48 to 520",
        'Image(alt, path, "", 320)',
        "FORWARD slashes",
        "timestamped name",
        "At most twelve Images",
        "an Accordion",
        "Tab",
      ]) {
        expect(text).toContain(needle);
      }
      // The table of bare paths it replaced.
      expect(text).not.toContain("cannot draw a picture");
      expect(text).not.toContain("a table of size by theme with a Badge");
    });

    it("name every kind of project: dev server, static folder, Storybook, Tauri and Electron", () => {
      for (const needle of ["Dev server", "Static folder", "Storybook", "Tauri", "mockIPC", "@tauri-apps/api/mocks", "vite build", "vite preview", "Electron", "preload"]) {
        expect(text).toContain(needle);
      }
    });

    it("keep the shots out of the repo, the real app unlaunched and nothing installed", () => {
      expect(text).toMatch(/WITHOUT a filename/);
      expect(text).toMatch(/never launch a project's real desktop app/);
      expect(text).toMatch(/Install nothing/);
      expect(text).toMatch(/in your scratch folder, never among the project's files/);
    });

    it("write no template or path of this machine, and no unclosed code fence", () => {
      expect(text).not.toMatch(/D:[\\/]|C:[\\/]|\/Users\/|1420/);
      expect(text).not.toContain("`");
      expect(text).not.toContain("${");
    });
  });
});
