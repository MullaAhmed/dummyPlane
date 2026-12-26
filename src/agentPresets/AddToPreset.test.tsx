// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { libraryPageStore } from "@/libraryPage/libraryPageStore";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { InPresets } from "./AddToPreset";
import { presetsIntentStore } from "./presetsIntentStore";
import { BLANK_PRESET } from "./store";
import { agentPresetsStore } from "./store";
import { presetsKey, type AgentPreset, type ProjectPresets } from "./types";

/* "In presets", on a skill's page and a plugin's: the presets that name it, and the menu that puts it in one or takes it out. */

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = presetsKey("p1");
const CANVAS: Workspace = { id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null };
const preset = (id: string, name: string, patch: Partial<AgentPreset> = {}): AgentPreset => ({ ...BLANK_PRESET, id, name, ...patch });

let host: HTMLDivElement;
let root: Root;
let settings: Map<string, unknown>;

beforeEach(() => {
  settings = new Map();
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return settings.get(a.key as string) ?? null;
    if (cmd === "set_setting") return void settings.set(a.key as string, structuredClone(a.value));
    if (cmd === "claude_extensions") return { skills: [{ id: "deploy", name: "deploy", source: "user", enabled: true }], plugins: [], mcp: [], agents: [] };
    if (cmd === "subagent_extras") return { skills: [{ name: "pdf", on: true }], mcpServers: [], plugins: [] };
    return undefined;
  });
  projectsStore.setState({
    projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: "p1",
    view: "project",
  });
  workspacesStore.setState({ projectId: "p1", workspaces: [CANVAS], activeId: "w1" });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  presetsIntentStore.setState({ intent: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  clearMocks();
});

const seed = (...presets: AgentPreset[]) => settings.set(KEY, { presets, defaultId: null, subagentDefaultId: null } satisfies ProjectPresets);
const skillsOf = (id: string) => (settings.get(KEY) as ProjectPresets).presets.find((p) => p.id === id)!.skills;
const show = (ids: string[]) => act(async () => root.render(<InPresets projectId="p1" kind="skills" name="deploy" ids={ids} />));
const within = () => [...host.querySelectorAll("[data-in-preset]")].map((el) => el.textContent);
const picks = () => [...document.querySelectorAll<HTMLElement>("[data-preset-pick]")];
const open = () => act(async () => void host.querySelector("[data-add-to-preset]")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })));

it("names the presets that hold it, and leads to one of them", async () => {
  seed(preset("a", "Alpha", { skills: ["deploy"] }), preset("b", "Beta"));
  await show(["deploy"]);
  await vi.waitFor(() => expect(within()).toEqual(["Alpha"]));
  await act(async () => host.querySelector<HTMLElement>("[data-in-preset]")!.click());
  expect(presetsIntentStore.getState().intent).toEqual({ kind: "edit", projectId: "p1", presetId: "a" });
  expect(libraryPageStore.getState().section).toBe("presets");
});

it("puts it in several presets without closing, saved at each tick, and takes it out, what else they hold kept", async () => {
  seed(preset("a", "Alpha", { skills: ["lint"] }), preset("b", "Beta"));
  await show(["deploy"]);
  await open();
  await vi.waitFor(() => expect(picks().map((el) => el.textContent)).toEqual(["Alpha", "Beta"]));
  await act(async () => picks()[0].click());
  await act(async () => picks()[1].click());
  await vi.waitFor(() => expect([skillsOf("a"), skillsOf("b")]).toEqual([["lint", "deploy"], ["deploy"]]));
  expect(picks().map((el) => el.getAttribute("aria-checked"))).toEqual(["true", "true"]);
  await act(async () => picks()[0].click());
  await vi.waitFor(() => expect(skillsOf("a")).toEqual(["lint"]));
  expect(within()).toEqual(["Beta"]);
});

it("offers only presets whose tool finds it here, and says so when none does", async () => {
  // Codex lists another skill, and Grok takes no list of skills at all.
  seed(preset("a", "Alpha"), preset("c", "Cod", { agent: "codex" }), preset("g", "Grokky", { agent: "grok" }));
  await show(["deploy"]);
  await open();
  await vi.waitFor(() => expect(picks().map((el) => el.textContent)).toEqual(["Alpha"]));
  await act(async () => root.render(null));
  await show(["nowhere"]);
  await open();
  await vi.waitFor(() => expect(document.querySelector('[role="menuitem"][data-disabled]')?.textContent).toBeTruthy());
  expect(picks()).toEqual([]);
});

it("still lets one that names it, though its tool no longer finds it, go", async () => {
  seed(preset("a", "Alpha", { skills: ["gone"] }));
  await show(["gone"]);
  await open();
  await vi.waitFor(() => expect(picks()).toHaveLength(1));
  await act(async () => picks()[0].click());
  await vi.waitFor(() => expect(skillsOf("a")).toEqual([]));
});
