// @vitest-environment happy-dom
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { arrive, showNode } from "@/canvas/arrive";
import { requestCloseFleet } from "@/fleet/fleets";
import { pasteIntoTerminal } from "@/nodes/terminal/registry";
import { focusNode } from "@/canvas/focusNode";
import { NEW_MISSION, type MissionState } from "@/mission/mission";
import { stopMissionAsked } from "@/nodes/fleet/stopAsked";
import type { FleetPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { labelOf, sectionOf, type CommandContext } from "../command";
import { pendingUiRequest } from "../uiRequests";
import { FLEET } from "./fleet";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/arrive", () => ({ arrive: vi.fn(), showNode: vi.fn(), arrivingNode: vi.fn(() => null) }));
vi.mock("@/fleet/fleets", () => ({ requestCloseFleet: vi.fn() }));
vi.mock("@/canvas/focusNode", () => ({ focusNode: vi.fn() }));
vi.mock("@/nodes/fleet/stopAsked", () => ({ stopMissionAsked: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ pasteIntoTerminal: vi.fn() }));
vi.mock("@/radial/bridges", () => ({ readClipboardText: vi.fn(() => Promise.resolve("texte")) }));

const palette: CommandContext = { project: true, workspaceId: "w1", terminalCount: 0, terminalId: null };
const ring: CommandContext = { ...palette, fleetId: "chef" };
const find = (id: string) => FLEET.find((c) => c.id === id)!;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "chef de backend" } });
});

describe("Fleet · <nom>", () => {
  it("is the radial menu's only: the palette never points at a fleet", () => {
    expect(FLEET.filter((c) => c.available(palette))).toEqual([]);
    expect(FLEET.map((c) => labelOf(c, ring))).toEqual([
      "Overnight run…",
      "Board",
      "Manager",
      "Stop the mission",
      "Loops…",
      "Write an instruction",
      "Rename",
      "Link",
      "Paste",
      "Close the fleet",
      "Quick note",
      "Copy link",
      "Pause all",
      "Resume all",
      "Remote Control for the team",
      "Clean up leftovers…",
      "Leave the group",
    ]);
    expect(sectionOf(find("fleet.rename"), ring)).toBe("Fleet · chef de backend");
  });

  it("does what the fleet's own controls do", async () => {
    await find("fleet.write").run(ring);
    expect(arrive).toHaveBeenCalledWith("chef");
    await find("fleet.rename").run(ring);
    expect(showNode).toHaveBeenCalledWith("chef");
    expect(pendingUiRequest()).toEqual({ kind: "renameFleet", id: "chef" });
    await find("fleet.link").run(ring);
    expect(uiStore.getState().linking).toBe("chef");
    await find("fleet.paste").run(ring);
    expect(arrive).toHaveBeenCalledWith("chef");
    expect(pasteIntoTerminal).toHaveBeenCalledWith("chef", "texte");
    await find("fleet.remove").run(ring);
    expect(requestCloseFleet).toHaveBeenCalledWith("chef");
  });
});

describe("the mission's own actions, above the Fleet's chores", () => {
  const mission = (patch: Partial<FleetPayload["mission"] & object>) => nodesStore.getState().update("chef", { mission: { ...NEW_MISSION, ...patch } });
  const stateOf = (state: MissionState, patch: Partial<typeof NEW_MISSION> = {}) => mission({ state, ...patch });
  const ids = () => FLEET.filter((c) => c.available(ring)).map((c) => c.id);

  it("offers the overnight run while the mission is being set up, once, and asks the Fleet's header to open its dialog", async () => {
    stateOf("redaction");
    expect(ids()).toContain("fleet.overnight");
    await find("fleet.overnight").run(ring);
    expect(pendingUiRequest()).toEqual({ kind: "overnightRun", id: "chef" });
    stateOf("plan", { overnight: true } as never);
    expect(ids()).not.toContain("fleet.overnight");
    stateOf("en_cours");
    expect(ids()).not.toContain("fleet.overnight");
  });

  it("offers the board and the Manager once they stand on the canvas, and brings each into view", async () => {
    stateOf("en_cours", { board: "b1", manager: "m1" });
    expect(ids()).not.toContain("fleet.board");
    expect(ids()).not.toContain("fleet.manager");
    await nodesStore.getState().create("b1", { workspaceId: "w1", kind: "kanban", payload: { name: "Board" } as never });
    await nodesStore.getState().create("m1", { workspaceId: "w1", kind: "terminal", payload: { title: "M", name: "M", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
    expect(ids()).toEqual(expect.arrayContaining(["fleet.board", "fleet.manager"]));
    await find("fleet.board").run(ring);
    expect(focusNode).toHaveBeenLastCalledWith("b1");
    await find("fleet.manager").run(ring);
    expect(focusNode).toHaveBeenLastCalledWith("m1");
  });

  it("offers Stop the mission only while it runs, in danger ink, and asks first", async () => {
    stateOf("plan");
    expect(ids()).not.toContain("fleet.stop");
    stateOf("en_cours");
    expect(ids()).toContain("fleet.stop");
    expect(find("fleet.stop").tone).toBe("danger");
    await find("fleet.stop").run(ring);
    expect(stopMissionAsked).toHaveBeenCalledWith("chef");
  });

  it("offers the loops always, and cleaning up leftovers except while the team forms", async () => {
    stateOf("lancement");
    expect(ids()).toContain("fleet.loops");
    expect(ids()).not.toContain("fleet.cleanUp");
    await find("fleet.loops").run(ring);
    expect(pendingUiRequest()).toEqual({ kind: "loops", instant: true });
    stateOf("terminee");
    expect(ids()).toContain("fleet.cleanUp");
  });

  it("greys Pause all and Resume all, with the reason, while no agent is linked; Remote Control is a Claude Fleet's", () => {
    expect(find("fleet.pauseAll").disabled!(ring)).toBe("no agent linked");
    expect(find("fleet.resumeAll").disabled!(ring)).toBe("no agent linked");
    expect(find("fleet.remoteControl").checked).toBeTypeOf("function");
  });
});
