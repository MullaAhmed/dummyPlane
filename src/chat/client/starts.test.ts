// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { agentPresetsStore } from "@/agentPresets/store";
import { shellStore } from "@/engine/roster";
import { emptyShell } from "@/engine/shell";
import { projectsStore, type Project } from "@/store/projects";

vi.mock("@excalidraw/excalidraw", () => ({}));
const { sayStarts, startsMessage } = await import("./starts");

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

it("says it again when a preset changes, and no more once ended", async () => {
  presets({ a: preset(null), b: preset(null), c: preset(null), d: preset(null) }, { a: "ready", b: "ready", c: "ready", d: "ready" });
  const tell = vi.fn();
  const end = sayStarts(tell);
  await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
  presets({ a: preset("edits"), b: preset(null), c: preset(null), d: preset(null) }, { a: "ready", b: "ready", c: "ready", d: "ready" });
  agentPresetsStore.setState({ version: agentPresetsStore.getState().version + 1 });
  await vi.waitFor(() => expect(tell).toHaveBeenLastCalledWith({ dp: "starts", modes: expect.objectContaining({ "e-a": "edits" }) }));
  end();
  agentPresetsStore.setState({ version: agentPresetsStore.getState().version + 1 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(tell).toHaveBeenCalledTimes(2);
});
