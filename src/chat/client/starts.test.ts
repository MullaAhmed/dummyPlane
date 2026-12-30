// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { agentPresetsStore } from "@/agentPresets/store";
import { shellStore } from "@/engine/roster";
import { engineModelsStore } from "@/agents/engineModels";
import { emptyShell } from "@/engine/shell";
import { projectsStore, type Project } from "@/store/projects";

vi.mock("@excalidraw/excalidraw", () => ({}));
const settings = vi.hoisted(() => ({ model: "opus", effort: "high" }) as { model?: string; effort?: string });
vi.mock("@/ipc/claudeExtensions", async (original) => ({ ...(await original<typeof import("@/ipc/claudeExtensions")>()), claudeLaunchDefaults: async () => settings }));
vi.mock("@/accounts/store", async (original) => ({ ...(await original<typeof import("@/accounts/store")>()), loadAccounts: async () => undefined }));
const { isNewChat, sayStarts, startsMessage } = await import("./starts");

const project = (id: string, path: string) => ({ id, name: id, path, lastOpenedAt: 0, missing: false }) as Project;
const preset = (permission: string | null, agent = "claude") => ({ defaultId: "d", presets: [{ id: "d", agent, permission }] }) as never;
const presets = (byProject: Record<string, never>, status: Record<string, "ready" | "error">, load = async (id: string) => byProject[id]) => agentPresetsStore.setState({ byProject, status, load } as never);

beforeEach(() => {
  projectsStore.setState({ projects: [project("a", "C:/api"), project("b", "C:/web"), project("c", "C:/docs"), project("d", "C:/lib")] });
  const at = (id: string, workspaceRoot: string) => ({ id, title: id, workspaceRoot });
  shellStore.setState({ shell: { ...emptyShell, projects: { "e-a": at("e-a", "C:\\api"), "e-b": at("e-b", "C:\\web"), "e-c": at("e-c", "C:\\docs"), "e-d": at("e-d", "C:\\lib"), "e-x": at("e-x", "C:/elsewhere") } } } as never);
});

it("says Auto, or what a project's Default preset for Claude allows; asks where that cannot be known", async () => {
  presets({ a: preset(null), b: preset("ask"), c: preset("ask", "codex"), d: preset(null) }, { a: "ready", b: "ready", c: "ready", d: "error" });
  expect((await startsMessage()).modes).toEqual({ "e-a": "auto", "e-b": "asks", "e-c": "auto", "e-d": "asks", "e-x": "asks" });
});

it("says the model and the effort too: the preset's, else the person's settings', an alias as the model it stands for", async () => {
  const own = { defaultId: "own", presets: [{ id: "own", agent: "claude", permission: null, model: "claude-haiku-5-5", effort: "low" }] } as never;
  presets({ a: preset(null), b: own, c: preset(null), d: preset(null) }, { a: "ready", b: "ready", c: "ready", d: "ready" });
  const { models } = await startsMessage();
  expect(models["e-a"]).toEqual({ slug: "claude-opus-5-6", name: "Opus 5.6", effort: "high" });
  expect(models["e-b"]).toEqual({ slug: "claude-haiku-5-5", name: "Haiku 5.5", effort: "low" });
});

it("says the window a model's name says itself, where the model has a choice", async () => {
  const windows = [{ id: "200k", name: "200k", usual: true as const }, { id: "1m", name: "1M" }];
  engineModelsStore.setState({ models: [{ model: "claude-sonnet-4-6", aliases: ["sonnet"], levels: ["high"], switches: [], windows }, { model: "claude-opus-5-6", aliases: ["opus"], levels: ["high"], switches: [] }] });
  const { model } = settings;
  settings.model = "sonnet[1m]";
  expect(Object.values((await startsMessage()).models)).toContainEqual({ slug: "claude-sonnet-4-6", name: "Sonnet 4.6", effort: "high", contextWindow: "1m" });
  settings.model = "opus[1m]";
  expect(Object.values((await startsMessage()).models)).toContainEqual({ slug: "claude-opus-5-6", name: "Opus 5.6", effort: "high" });
  settings.model = model;
  engineModelsStore.setState({ models: [] });
});

it("knows the page's screens of a chat not started yet", () => {
  expect(["/", "/draft/d1", "/env/t1", "/settings"].map(isNewChat)).toEqual([true, true, false, false]);
});

it("says it again when a preset changes, and no more once ended", async () => {
  presets({ a: preset(null), b: preset(null), c: preset(null), d: preset(null) }, { a: "ready", b: "ready", c: "ready", d: "ready" });
  const tell = vi.fn();
  const { again, end } = sayStarts(tell);
  await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
  presets({ a: preset("edits"), b: preset(null), c: preset(null), d: preset(null) }, { a: "ready", b: "ready", c: "ready", d: "ready" });
  agentPresetsStore.setState({ version: agentPresetsStore.getState().version + 1 });
  await vi.waitFor(() => expect(tell).toHaveBeenLastCalledWith(expect.objectContaining({ dp: "starts", modes: expect.objectContaining({ "e-a": "edits" }) })));
  again();
  await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(3));
  end();
  agentPresetsStore.setState({ version: agentPresetsStore.getState().version + 1 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(tell).toHaveBeenCalledTimes(3);
});
