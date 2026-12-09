// @vitest-environment happy-dom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { placeFleet } from "@/agents/quickActions";
import { addFleetToGroup } from "@/fleet/fleets";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { labelOf, sectionOf, type Command, type CommandContext } from "../command";
import { functionSections } from "../functions";
import { AGENT_COMMANDS } from "./agents";
import { CURRENT } from "./current";
import { withFleetTypes, withLaunchOrder } from "./fleetTypes";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/arrive", () => ({ showNode: vi.fn(() => true), arrive: vi.fn(), arrivingNode: vi.fn(() => null) }));
vi.mock("@/canvas/canvasFocus", () => ({ focusGroup: vi.fn(() => true), releaseToCanvas: vi.fn() }));
vi.mock("@/agents/quickActions", () => ({ launchAt: vi.fn(), newConsole: vi.fn(), newTerminalInFolder: vi.fn(), placeFleet: vi.fn() }));
vi.mock("@/kanban/place", () => ({ placeKanban: vi.fn() }));
vi.mock("@/agents/broadcast", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/broadcast")>()), pauseAll: vi.fn(), resumeAll: vi.fn() }));
vi.mock("@/agents/groups", () => ({ requestCloseGroup: vi.fn(), ungroup: vi.fn(), setGroupFolded: vi.fn(), groupMembers: vi.fn(() => []), leaveGroup: vi.fn() }));
vi.mock("@/fleet/fleets", () => ({ addFleetToGroup: vi.fn(() => Promise.resolve()) }));
vi.mock("@/agents/arrangeCanvas", () => ({ arrangeWorkspace: vi.fn() }));
vi.mock("@/agents/terminals", () => ({ duplicateTerminal: vi.fn(), requestClose: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ relaunchTerminal: vi.fn(), stopTerminal: vi.fn(), terminalSelection: vi.fn(() => ""), pasteIntoTerminal: vi.fn(), pasteImageIntoTerminal: vi.fn() }));
vi.mock("@/nodes/terminal/minimize", () => ({ minimizeTerminal: vi.fn(), expandTerminal: vi.fn() }));
vi.mock("@/radial/bridges", () => ({ readClipboard: vi.fn(), clipboardTextOf: vi.fn() }));

const type = (id: string, name: string): FleetType => ({
  id,
  name,
  description: "",
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
});
const types = [type("t-audit", "Design audit"), type("t-bugs", "Bug sweep")];
const base: readonly Command[] = [...AGENT_COMMANDS, ...CURRENT];
const inProject: CommandContext = { project: true, workspaceId: "w1", terminalCount: 0, terminalId: null };
const onGroup: CommandContext = { ...inProject, groupId: "g1" };
const find = (commands: readonly Command[], id: string) => commands.find((c) => c.id === id)!;

beforeAll(() => mockIPC(() => undefined));
beforeEach(() => {
  vi.clearAllMocks();
  canvasStore.setState({ frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }] });
});
afterAll(() => clearMocks());

describe("the palette's lines for the fleet types", () => {
  it("adds none, and hands back the same commands, when the repo has no fleet type", () => {
    expect(withFleetTypes(base, [])).toBe(base);
  });

  it("lists Fleet: <type> right after Fleet, and Link a Fleet: <type> right after Link a Fleet; the plain ones stay", () => {
    const all = withFleetTypes(base, types);
    const labels = all.map((c) => labelOf(c, onGroup));
    const at = (label: string) => labels.indexOf(label);
    expect(labels.slice(at("Fleet"), at("Fleet") + 3)).toEqual(["Fleet", "Fleet: Design audit", "Fleet: Bug sweep"]);
    expect(labels.slice(at("Link a Fleet"), at("Link a Fleet") + 3)).toEqual(["Link a Fleet", "Link a Fleet: Design audit", "Link a Fleet: Bug sweep"]);
    // Nothing else moved: the registry's commands are all there, in their order.
    expect(all.filter((c) => base.includes(c))).toEqual([...base]);
    expect(all).toHaveLength(base.length + 2 * types.length);
  });

  it("puts each in the section of its plain line: the agents', and the group's", () => {
    const all = withFleetTypes(base, types);
    expect(sectionOf(find(all, "agent.fleet.t-audit"), onGroup)).toBe(sectionOf(find(all, "agent.fleet"), onGroup));
    expect(sectionOf(find(all, "group.linkFleet.t-bugs"), onGroup)).toBe("Group · Serveurs");
  });

  it("makes a fleet of the type where the radial menu was pressed, else where the palette puts it, and the plain one stays Generic", async () => {
    const all = withFleetTypes(base, types);
    await find(all, "agent.fleet.t-audit").run(inProject);
    expect(placeFleet).toHaveBeenLastCalledWith(undefined, "t-audit");
    const at = { x: 10, y: 20 };
    await find(all, "agent.fleet.t-bugs").run({ ...inProject, at });
    expect(placeFleet).toHaveBeenLastCalledWith(at, "t-bugs");
    await find(all, "agent.fleet").run({ ...inProject, at });
    expect(placeFleet).toHaveBeenLastCalledWith(at);
  });

  it("links a fleet of the type to the group of the moment, and the plain one links a Generic fleet", async () => {
    const all = withFleetTypes(base, types);
    await find(all, "group.linkFleet.t-audit").run(onGroup);
    expect(addFleetToGroup).toHaveBeenLastCalledWith("g1", "t-audit");
    await find(all, "group.linkFleet").run(onGroup);
    expect(addFleetToGroup).toHaveBeenLastCalledWith("g1");
  });

  it("is there only in a project, and the group's only with a group", () => {
    const all = withFleetTypes(base, types);
    expect(find(all, "agent.fleet.t-audit").available(inProject)).toBe(true);
    expect(find(all, "agent.fleet.t-audit").available({ project: false, workspaceId: null, terminalCount: 0, terminalId: null })).toBe(false);
    expect(find(all, "group.linkFleet.t-audit").available(onGroup)).toBe(true);
    expect(find(all, "group.linkFleet.t-audit").available(inProject)).toBe(false);
  });

  it("is found by the fleet words and by the type's name", () => {
    const all = withFleetTypes(base, types);
    const found = (query: string) => functionSections(all, onGroup, query).flatMap((s) => s.items.map((i) => i.label));
    expect(found("fleet")).toEqual(expect.arrayContaining(["Fleet", "Fleet: Design audit", "Fleet: Bug sweep", "Link a Fleet: Design audit"]));
    expect(found("design audit")).toEqual(expect.arrayContaining(["Fleet: Design audit", "Link a Fleet: Design audit"]));
    expect(found("design audit")).not.toContain("Fleet: Bug sweep");
  });
});

describe("the Launch lines in the launch lists' order", () => {
  const agents = ["claude", "codex", "gemini", "qwen", "cursor", "opencode", "aider", "ollama", "shell", "custom"].map((id) => ({ id, available: ["gemini", "codex", "shell", "custom"].includes(id) })) as never;
  const launchIds = (commands: readonly Command[]) => commands.filter((c) => c.id.startsWith("agent.launch.")).map((c) => c.id.slice("agent.launch.".length));

  it("moves the agents among the slots they had: the first installed leads, the missing follow by name", () => {
    const ordered = withLaunchOrder(AGENT_COMMANDS, agents);
    expect(launchIds(ordered)).toEqual(["codex", "gemini", "aider", "claude", "cursor", "grok", "opencode", "qwen", "ollama", "shell"]);
    expect(ordered.map((c) => c.id.startsWith("agent.launch."))).toEqual(AGENT_COMMANDS.map((c) => c.id.startsWith("agent.launch.")));
    expect(ordered).toHaveLength(AGENT_COMMANDS.length);
  });

  it("leaves every other command where it was", () => {
    const ordered = withLaunchOrder(AGENT_COMMANDS, agents);
    expect(ordered.filter((c) => !c.id.startsWith("agent.launch.")).map((c) => c.id)).toEqual(AGENT_COMMANDS.filter((c) => !c.id.startsWith("agent.launch.")).map((c) => c.id));
  });
});
