// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { CommandContext } from "@/commands/command";
import { agentsStore } from "@/agents/agentsStore";
import { menuLayoutStore } from "@/menus/menuLayout";
import { nodesStore } from "@/store/nodes";
import { lineAt, levelView, viewOf } from "./arc";
import { chooseSlot } from "./choose";
import { openRadial, radialStore } from "./radialState";
import { lineOf, RINGS, type RingKind, type RingSlot } from "./rings";
import { ringSlotsOf } from "./ringSlots";

vi.mock("@excalidraw/excalidraw", () => ({}));

const ctx: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman", at: { x: 0, y: 0 }, groupId: "g1", fleetId: "chef" };
const layout = (id: "ring.terminal" | "ring.canvas" | "ring.group", ring: string[], more: string[], hidden: string[]) => menuLayoutStore.setState({ layouts: { [id]: { ring, more, hidden } } as never });
const last = <T,>(list: readonly T[]) => list[list.length - 1]!;
const labels = (kind: RingKind) => ringSlotsOf(kind, ctx).map((slot) => lineOf(slot, ctx)!.label);
const TERMINAL = ["terminal.review", "terminal.paste", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pauseResume"];
const TERMINAL_MORE = ["terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange"];

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
});
beforeEach(() => {
  menuLayoutStore.setState({ layouts: {} });
  radialStore.setState({ ring: null });
  agentsStore.setState({ loaded: true, agents: [{ id: "claude", available: true }, { id: "codex", available: true }, { id: "shell", available: true }] } as never);
});
afterEach(() => {
  menuLayoutStore.setState({ layouts: {} });
  vi.restoreAllMocks();
});

describe("a ring follows the layout the person saved", () => {
  it("is RINGS itself with no saved layout, for every ring: the default is never changed", () => {
    for (const kind of Object.keys(RINGS) as RingKind[]) expect(ringSlotsOf(kind, ctx), kind).toBe(RINGS[kind]);
  });

  it("leaves a hidden chip out, the others spreading again round the dial", () => {
    layout("ring.terminal", TERMINAL.filter((k) => k !== "terminal.paste"), TERMINAL_MORE, ["terminal.paste"]);
    const slots = ringSlotsOf("terminal", ctx);
    expect(slots).toHaveLength(7);
    expect(labels("terminal")).toEqual(["Review changes", "Rename", "Restart", "Close", "Quick note", "Pause", "More"]);
    expect(viewOf(openedRing("terminal")).count).toBe(7);
    // The ring's own More stays in the last place.
    expect(slots.slice(-1)[0]!.command).toBeNull();
  });

  it("puts a More entry pinned onto the ring on it, and what it displaced in More", () => {
    layout("ring.terminal", ["terminal.copy", ...TERMINAL.slice(1)], ["terminal.review", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange"], ["terminal.addToChat"]);
    expect(labels("terminal")[0]).toBe("Copy");
    const more = last(ringSlotsOf("terminal", ctx));
    expect(more.arc!(ctx).map((slot) => lineOf(slot, ctx)!.label)).toEqual(["Review changes", "Stop the process", "Duplicate", "Leave the group", "Arrange"]);
  });

  it("drops More when it holds nothing and brings it back when it holds something", () => {
    layout("ring.terminal", [...TERMINAL, "terminal.copy"], [], ["terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange", "terminal.addToChat"]);
    expect(ringSlotsOf("terminal", ctx)).toHaveLength(8);
    expect(ringSlotsOf("terminal", ctx).some((slot) => slot.command === null)).toBe(false);
    layout("ring.terminal", TERMINAL, ["terminal.copy"], ["terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange", "terminal.addToChat"]);
    expect(ringSlotsOf("terminal", ctx)).toHaveLength(8);
    expect(last(ringSlotsOf("terminal", ctx)).command).toBeNull();
  });

  it("holds more than eight in More by paging it: ten entries show seven and More (3), More in the last place", () => {
    const entries = ["terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange", "terminal.minimize", "terminal.copyLink", ...TERMINAL.slice(0, 3)];
    layout("ring.terminal", TERMINAL.slice(3), entries, ["terminal.addToChat"]);
    const more = last(ringSlotsOf("terminal", ctx));
    expect(ringSlotsOf("terminal", ctx)).toHaveLength(5);
    const view = levelView({ slot: 4, slots: more.arc!(ctx), context: ctx, label: "More", parent: null });
    expect(view.count).toBe(8);
    expect(lineAt(view, 7)?.label).toBe("More (3)");
    expect(lineAt(view, 6)?.label).toBe("Copy link");
  });

  it("shows an installed agent's launch pinned on the canvas ring, by its own name and mark", () => {
    layout("ring.canvas", ["launch.default", "agent.launch.codex", "agent.inFolder", "agent.fleet", "drawing.paste", "scene.arrange", "agent.other", "studio.kanban"], [], ["launch.second"]);
    const slots = ringSlotsOf("canvas", ctx);
    expect(slots).toHaveLength(8);
    expect(lineOf(slots[1]!, ctx)).toMatchObject({ short: "Codex", enabled: true });
    expect(lineOf(slots[1]!, ctx)!.label).toMatch(/Codex/);
  });

  it("gives Console, Overview, Copy link and Minimize a ring word and a glyph", () => {
    // A saved layout names what it hides: a default it does not mention comes back where the default puts it.
    layout("ring.canvas", ["agent.console", "canvas.overview"], [], ["launch.default", "launch.second", "agent.inFolder", "agent.fleet", "drawing.paste", "scene.arrange", "agent.other", "studio.kanban"]);
    expect(ringSlotsOf("canvas", ctx).map((slot) => lineOf(slot, ctx)!.short)).toEqual(["Console", "Overview"]);
    layout("ring.terminal", ["terminal.copyLink", "terminal.minimize"], [], [...TERMINAL, ...TERMINAL_MORE, "terminal.addToChat"]);
    expect(ringSlotsOf("terminal", ctx).map((slot) => lineOf(slot, ctx)!.short)).toEqual(["Copy link", "Minimize"]);
  });

  it("goes back to the default on a reset", () => {
    layout("ring.terminal", TERMINAL.slice(1), TERMINAL_MORE, []);
    expect(ringSlotsOf("terminal", ctx)).not.toBe(RINGS.terminal);
    menuLayoutStore.setState({ layouts: {} });
    expect(ringSlotsOf("terminal", ctx)).toBe(RINGS.terminal);
  });

  it("keeps a row that depends on the moment in its place, greyed with its reason (Leave the group outside a group)", () => {
    layout("ring.terminal", TERMINAL, TERMINAL_MORE, []);
    const leave = last(ringSlotsOf("terminal", ctx)).arc!(ctx).find((slot) => lineOf(slot, ctx)!.label === "Leave the group")!;
    expect(lineOf(leave, { ...ctx, groupId: undefined })).toMatchObject({ enabled: false });
  });

  it("leaves out a slot a node cannot use before it lays the places out: no hole, the others spreading again (the capability seam)", () => {
    const slot = RINGS.terminal[1] as RingSlot & { absent?: (ctx: CommandContext) => boolean };
    slot.absent = () => true;
    try {
      expect(ringSlotsOf("terminal", ctx)).toHaveLength(7);
      layout("ring.terminal", TERMINAL, TERMINAL_MORE, []);
      expect(ringSlotsOf("terminal", ctx)).toHaveLength(7);
    } finally {
      delete slot.absent;
    }
  });

  it("runs what a click on a customised ring's chip points at, by its place in the customised ring", async () => {
    layout("ring.terminal", TERMINAL.filter((k) => k !== "terminal.paste"), TERMINAL_MORE, ["terminal.paste"]);
    openRadial(openedRing("terminal"));
    // « Rename » moved up to place 1.
    chooseSlot(1, { keyboard: true });
    expect(radialStore.getState().ring).toBeNull();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
});

function openedRing(kind: RingKind) {
  return { kind, client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { ...ctx }, pressed: false, sliding: false, hovered: null };
}
