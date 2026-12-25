// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { agentsStore } from "@/agents/agentsStore";
import type { CommandContext } from "@/commands/command";
import { labelOf, runCommand, sectionOf } from "@/commands/command";
import { pendingUiRequest } from "@/commands/uiRequests";
import type { TeamPreset } from "./model";
import { presetCommands } from "./commands";
import { presetsStore } from "./store";
import { deployPreset } from "./deploy";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "n" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));
vi.mock("./deploy", () => ({ deployPreset: vi.fn(async () => ({ groups: 2, agents: 3, fleets: 1, substituted: 1, fleetsSkipped: 0 })) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }) }));

const preset = (name: string, id: string): TeamPreset => ({
  id,
  name,
  savedAt: 1,
  groups: [{ name: "G", role: "docs", agents: ["claude", "codex"], x: 0, y: 0 }, { name: "H", role: "backend", agents: ["claude"], x: 900, y: 0 }],
  fleets: [],
});
const project: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null };
const home: CommandContext = { project: false, workspaceId: null, terminalCount: 0, terminalId: null };

beforeEach(() => {
  mockIPC(() => null);
  vi.clearAllMocks();
  presetsStore.setState({ presets: [preset("Dev HQ", "1")], loaded: true });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], shells: [], loaded: true });
  canvasStore.setState({
    api: { getSceneElements: () => [], getAppState: () => ({}) } as never,
    view: { ...EMPTY_VIEW, width: 1000, height: 800 },
    frames: [{ id: "g", name: "G", x: 0, y: 0, width: 10, height: 10, group: { role: "docs", pantheon: "egyptian" }, memberIds: ["t"] }],
  });
});
afterEach(() => clearMocks());

describe("the lines of the palette", () => {
  it("lists save, then deploy and delete for each preset, with the agents announced", () => {
    const commands = presetCommands([preset("Dev HQ", "1"), preset("Tests", "2")]);
    expect(commands.map((c) => c.id)).toEqual(["presets.save", "presets.deploy.1", "presets.remove.1", "presets.deploy.2", "presets.remove.2"]);
    expect(commands.map((c) => labelOf(c, project))).toEqual([
      "Save the team as a preset…",
      "Deploy team: Dev HQ (3 agents)",
      "Delete saved team: Dev HQ",
      "Deploy team: Tests (3 agents)",
      "Delete saved team: Tests",
    ]);
    expect(sectionOf(commands[0], project)).toBe("Teams");
  });

  it("offers nothing at home, and no save without a group of agents on screen", () => {
    const commands = presetCommands([preset("Dev HQ", "1")]);
    expect(commands.filter((c) => c.available(home))).toEqual([]);
    canvasStore.setState({ frames: [] });
    expect(commands.filter((c) => c.available(project)).map((c) => c.id)).toEqual(["presets.deploy.1", "presets.remove.1"]);
  });

  it("asks for a name to save, through a request to the interface", () => {
    runCommand(presetCommands([])[0], project);
    expect(pendingUiRequest()).toEqual({ kind: "savePreset" });
  });

  it("deploys through deployPreset, and says what it did, the replaced agents too", async () => {
    const [, deploy] = presetCommands([preset("Dev HQ", "1")]);
    runCommand(deploy, project);
    await vi.waitFor(() => expect(deployPreset).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Team “Dev HQ” deployed", { description: "2 groups, 3 agents, 1 Fleet" }));
    expect(toast.warning).toHaveBeenCalledWith("1 agent uses the default instead", { description: "Its own is not on this computer" });
  });

  it("names the CLIs that run a Fleet, from the capability table, when a fleet could not be placed", async () => {
    vi.mocked(deployPreset).mockResolvedValueOnce({ groups: 1, agents: 1, fleets: 0, substituted: 0, fleetsSkipped: 2 });
    runCommand(presetCommands([preset("Dev HQ", "1")])[1], project);
    await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledWith("2 Fleets not placed", { description: "Fleets need Claude or Codex" }));
  });

  it("deletes a preset", async () => {
    const [, , remove] = presetCommands([preset("Dev HQ", "1")]);
    runCommand(remove, project);
    await vi.waitFor(() => expect(presetsStore.getState().presets).toEqual([]));
    // A search that ranks the delete line first must not cost a preset: the toast takes it back.
    const [, options] = vi.mocked(toast.success).mock.calls.find(([text]) => text === "Saved team “Dev HQ” deleted")! as [string, { action: { label: string; onClick: () => void } }];
    expect(options.action.label).toBe("Undo");
    options.action.onClick();
    await vi.waitFor(() => expect(presetsStore.getState().presets.map((p) => p.name)).toEqual(["Dev HQ"]));
  });

  const undoOf = (name: string) =>
    (vi.mocked(toast.success).mock.calls.find(([text]) => text === `Saved team “${name}” deleted`)! as unknown as [string, { action: { onClick: () => void } }])[1].action.onClick;

  it("takes a deleted preset back at its place in the list", async () => {
    const list = [preset("Dev HQ", "1"), preset("QA", "2"), preset("Docs", "3")];
    presetsStore.setState({ presets: list, loaded: true });
    runCommand(presetCommands(list)[4], project);
    await vi.waitFor(() => expect(presetsStore.getState().presets.map((p) => p.id)).toEqual(["1", "3"]));
    undoOf("QA")();
    await vi.waitFor(() => expect(presetsStore.getState().presets.map((p) => p.id)).toEqual(["1", "2", "3"]));
  });

  it("never takes a deleted preset back over one saved meanwhile under its name: both stay, the old one renamed", async () => {
    const [, , remove] = presetCommands([preset("Dev HQ", "1")]);
    runCommand(remove, project);
    await vi.waitFor(() => expect(presetsStore.getState().presets).toEqual([]));
    await presetsStore.getState().save(preset("dev hq", "9"));
    undoOf("Dev HQ")();
    await vi.waitFor(() => expect(presetsStore.getState().presets).toHaveLength(2));
    expect(presetsStore.getState().presets.map((p) => [p.id, p.name])).toEqual([
      ["1", "Dev HQ 2"],
      ["9", "dev hq"],
    ]);
    expect(toast.success).toHaveBeenCalledWith("Preset restored as “Dev HQ 2”", { description: "Its old name is taken" });
  });
});
