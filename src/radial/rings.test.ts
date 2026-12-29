// @vitest-environment happy-dom
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { ClipboardPaste, Group, Ungroup as UngroupIcon } from "lucide-react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, withArrangedLayout } from "@/canvas/groups";
import { forgetScene, rememberScene } from "@/canvas/sceneCache";
import { createNodeElement, toStoredKind } from "@/canvas/nodeElement";
import { labelOf, type CommandContext } from "@/commands/command";
import { COMMANDS } from "@/commands/registry";
import { agentsStore } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { arrangeAs } from "@/agents/arrangeAs";
import { launchAt } from "@/agents/quickActions";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { pendingUiRequest } from "@/commands/uiRequests";
import { arcOf, lineOf, moreSlotOf, ringLines, RINGS, wedgeCountOf, type RingKind, type RingSlot } from "./rings";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/arrangeCanvas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/arrangeCanvas")>()),
  arrangeWorkspace: vi.fn(),
}));
vi.mock("@/agents/arrangeAs", () => ({ arrangeAs: vi.fn() }));
vi.mock("@/agents/quickActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/quickActions")>()),
  launchAt: vi.fn(),
}));
vi.mock("@/nodes/terminal/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/nodes/terminal/registry")>()),
  terminalSelection: vi.fn(() => ""),
}));

const ctx: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman", at: { x: 0, y: 0 }, groupId: "g1", fleetId: "chef" };
const KINDS = Object.keys(RINGS) as RingKind[];
/** Each ring's More arc, clockwise: the wedges its More opens (none on the canvas ring, which has no More). */
const ARCS = Object.fromEntries(KINDS.map((kind) => [kind, moreSlotOf(kind) < 0 ? [] : RINGS[kind][moreSlotOf(kind)]!.arc!(ctx)])) as Record<RingKind, readonly RingSlot[]>;
const arcLines = (kind: RingKind, context: CommandContext) => ARCS[kind].map((slot) => lineOf(slot, context));
/** The ring's wedges as they show, More last. */
const labels = (kind: RingKind) => ringLines(kind, ctx).map((line) => line!.label);
const arcLabels = (kind: RingKind, context: CommandContext = ctx) => arcLines(kind, context).map((line) => line!.label);
/** A slot's command id: the registry's, or its own (a petal's); null for More. */
const idOf = (slot: RingSlot, context: CommandContext = ctx): string | null => {
  const { command } = slot;
  if (command === null) return null;
  if (typeof command === "function") return command(context);
  return typeof command === "string" ? command : command.id;
};
/** The wedges of the arc `slot` opens, as they show. */
const petalLines = (slot: RingSlot, context: CommandContext = ctx) => {
  const arc = arcOf(slot, context)!;
  return arc.slots.map((petal) => lineOf(petal, arc.context)!);
};
const LAYOUTS = ["Grid", "One row", "One column", "2 columns", "3 columns", "4 columns", "Tree"];

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "chef" } });
  canvasStore.setState({ frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: ["batman"] }] });
  agentsStore.setState({ agents: [{ id: "claude", available: true }] } as never);
});

describe("the rings", () => {
  it("gives each ring at most 8 wedges, More last included, no empty place, each a function of the registry, never twice with its arc", () => {
    for (const kind of KINDS) {
      expect(wedgeCountOf(kind), kind).toBeLessThanOrEqual(8);
      expect(ringLines(kind, ctx).every(Boolean), kind).toBe(true);
      // A ring with no arc has no More (the canvas's, Kanban in its place): no wedge is More, none opens an arc.
      if (ARCS[kind].length === 0) {
        expect(moreSlotOf(kind), kind).toBe(-1);
        expect(ringLines(kind, ctx).some((line) => line?.more), kind).toBe(false);
      } else {
        expect(moreSlotOf(kind), kind).toBe(wedgeCountOf(kind) - 1);
        expect(ringLines(kind, ctx)[moreSlotOf(kind)]).toMatchObject({ more: true, command: null, label: "More", short: "More", enabled: true });
      }
      const ids = [...RINGS[kind], ...ARCS[kind]].filter((slot) => slot.command !== null).map((slot) => idOf(slot)!);
      expect(new Set(ids).size, kind).toBe(ids.length);
      for (const id of ids) expect(COMMANDS.some((c) => c.id === id), id).toBe(true);
    }
  });

  it("names each ring's positions clockwise from the top, More last", () => {
    expect(labels("canvas")).toEqual(["Start Claude", "Start Terminal", "New terminal in a folder", "Fleet", "Paste", "Arrange", "Start another agent", "Board"]);
    expect(labels("terminal")).toEqual(["Review changes", "Paste", "Rename", "Restart", "Close", "Quick note", "Pause", "More"]);
    expect(labels("group")).toEqual(["Add an agent", "Rename the group", "Link a Fleet", "Pause group", "Close the group", "Arrange the group", "Resume group", "More"]);
    expect(labels("fleet")).toEqual(["Write an instruction", "Rename", "Close the Fleet", "Link", "Paste", "Quick note", "More"]);
    expect(labels("selection")).toEqual(["Copy", "Paste", "Duplicate", "Bring to front", "Delete", "Send to back", "Arrange the selection", "More"]);
  });

  it("restarts a chat from its Restart wedge, as its ⋯ menu does, under the key a saved ring knows", () => {
    const restart = RINGS.terminal.find((slot) => slot.short === "restart")!;
    const chat = { title: "", name: "Storm", agent: "claude", cwd: "C:/p", shell: "default", command: "", engine: { threadId: "t", model: "m", launched: true } };
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, storm: { id: "storm", workspaceId: "w1", kind: "terminal", payload: chat } as never } }));
    expect(idOf(restart, { ...ctx, terminalId: "storm" })).toBe("chat.restart");
    expect(lineOf(restart, { ...ctx, terminalId: "storm" })).toMatchObject({ enabled: true });
    expect(idOf(restart)).toBe("terminal.relaunch");
    expect(restart.key ?? restart.command).toBe("terminal.relaunch");
  });

  it("puts what the ring has no room for in its More arc, clockwise", () => {
    // The canvas ring has Kanban in More's place, and no arc (12 Nov).
    expect(arcLabels("canvas")).toEqual([]);
    expect(arcLabels("terminal")).toEqual(["Copy", "Stop the process", "Duplicate", "Leave the group", "Arrange the group", "Add to a chat"]);
    expect(arcLabels("group")).toEqual(["Ungroup", "Fold the group", "Zoom to group"]);
    expect(arcLabels("fleet")).toEqual(["Arrange", "Leave the group"]);
    // Excalidraw's own full menu last: nothing of it is lost.
    expect(arcLabels("selection")).toEqual(["Lock", "Drawing options"]);
  });

  it("keeps every function the rings had before their arcs, on the ring or in its arc", () => {
    const before: Record<RingKind, string[]> = {
      // Overview, export, import and PNG left the canvas ring for Kanban (12 Nov): the palette keeps them.
      canvas: ["agent.launch.claude", "agent.launch.shell", "agent.inFolder", "agent.fleet", "drawing.paste", "scene.arrange", "agent.other", "studio.kanban"],
      terminal: ["terminal.copy", "terminal.paste", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pause", "terminal.stop"],
      group: ["group.addAgent", "group.rename", "group.linkFleet", "group.pause", "group.close", "group.ungroup", "group.resume", "group.frame"],
      fleet: ["fleet.write", "fleet.rename", "fleet.remove", "fleet.link", "fleet.paste", "fleet.note"],
      selection: ["drawing.copy", "drawing.paste", "drawing.duplicate", "drawing.front", "drawing.delete", "drawing.back", "drawing.lock", "drawing.more"],
    };
    for (const kind of KINDS) {
      const reach = [...RINGS[kind], ...ARCS[kind]].map((slot) => idOf(slot));
      for (const id of before[kind]) expect(reach, `${kind}: ${id}`).toContain(id);
    }
  });

  it("makes every Arrange wedge open an arc of the seven layouts, in its place and still named Arrange", () => {
    // No ring gains or loses a slot: the wedge keeps its place and its name.
    expect(RINGS.canvas[5]).toMatchObject({ command: "scene.arrange", short: "arrange" });
    expect(RINGS.group[5]).toMatchObject({ command: "group.arrange", short: "arrange" });
    expect(RINGS.selection[6]).toMatchObject({ command: "scene.arrangeSelection", short: "arrange" });
    expect(ARCS.terminal.filter((slot) => slot.short === "arrange")).toHaveLength(1);
    expect(ARCS.fleet.filter((slot) => slot.short === "arrange")).toHaveLength(1);
    const arranging = [...Object.values(RINGS), ...Object.values(ARCS)].flat().filter((slot) => slot.short === "arrange");
    expect(arranging).toHaveLength(5);
    const selected = { ...ctx, selectionIds: ["a", "b"] };
    for (const slot of arranging) {
      expect(lineOf(slot, selected)!.opens).toBe(true);
      expect(petalLines(slot, selected).map((line) => line.label)).toEqual(LAYOUTS);
    }
  });

  it("never puts the list of layouts on a ring: no slot of any ring or arc resolves to a Choose a layout command, in any context", () => {
    const contexts: CommandContext[] = [ctx, { ...ctx, terminalId: "nobody", groupId: undefined }, { ...ctx, selectionIds: ["a", "b"] }, { ...ctx, selectionIds: [] }];
    for (const slot of [...Object.values(RINGS), ...Object.values(ARCS)].flat().filter((slot) => slot.command !== null)) {
      for (const context of contexts) expect(idOf(slot, context), String(slot.short)).not.toMatch(/arrangeAs$/);
    }
  });

  it("arranges in the layout picked what the wedge arranges: the canvas, the group, the selection, a node's group or else the whole canvas", async () => {
    const loose = { ...ctx, terminalId: "nobody", groupId: undefined };
    const arrangeSlot = (kind: RingKind) => ARCS[kind].find((slot) => slot.short === "arrange")!;
    const cases: [string, RingSlot, CommandContext, object][] = [
      // The palette's Choose a layout target: the selection when it holds several elements (nothing here), else the canvas.
      ["canvas", RINGS.canvas[5]!, ctx, { kind: "scene", only: [] }],
      ["group", RINGS.group[5]!, ctx, { kind: "group", id: "g1" }],
      // The selection alone, never the whole canvas.
      ["selection", RINGS.selection[6]!, { ...ctx, selectionIds: ["a", "b"] }, { kind: "selection", only: ["a", "b"] }],
      // A terminal in a group arranges its group; a loose one, and the Fleet, the whole canvas.
      ["terminal in a group", arrangeSlot("terminal"), ctx, { kind: "group", id: "g1" }],
      ["loose terminal", arrangeSlot("terminal"), loose, { kind: "scene", only: [] }],
      ["fleet", arrangeSlot("fleet"), ctx, { kind: "scene", only: [] }],
    ];
    for (const [name, slot, context, target] of cases) {
      const row = petalLines(slot, context)[1]!;
      expect([row.label, row.enabled], name).toEqual(["One row", true]);
      vi.mocked(arrangeAs).mockClear();
      vi.mocked(arrangeWorkspace).mockClear();
      await row.command!.run(row.context);
      expect(arrangeAs, name).toHaveBeenCalledTimes(1);
      expect(arrangeAs, name).toHaveBeenLastCalledWith("w1", target, "row");
      // Never the wedge's own Arrange, at once in the saved layout, and never the list.
      expect(arrangeWorkspace, name).not.toHaveBeenCalled();
      expect(pendingUiRequest()?.kind, name).not.toBe("arrangeMenu");
    }
  });

  it("marks the saved layout among the seven, which says so in the hub, and names each in a word or two", () => {
    arrangeLayoutStore.setState({ layout: "columns-3" });
    const lines = petalLines(RINGS.canvas[5]!);
    expect(lines.filter((line) => line.marked).map((line) => line.label)).toEqual(["3 columns"]);
    expect(lines.map((line) => line.note)).toEqual([null, null, null, null, "the saved layout", null, null]);
    expect(lines.map((line) => line.short)).toEqual(LAYOUTS);
    expect(lines.every((line) => line.enabled && !line.opens && line.reason === null)).toBe(true);
    arrangeLayoutStore.setState({ layout: "grid" });
  });

  it("marks a group's own layout on its Arrange, never the canvas's setting it does not use (2026-12-17: Thor's flowchart ticked Grid)", async () => {
    arrangeLayoutStore.setState({ layout: "grid" });
    await nodesStore.getState().create("robin", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Robin", name: "Robin", agent: "claude", cwd: "C:/code", shell: "default", command: "", spawnedBy: "batman" },
    });
    const terminal = (id: string, x: number) => ({ ...(createNodeElement("terminal", { x, y: 0 }) as unknown as ExcalidrawElement), id, frameId: "g1" }) as ExcalidrawElement;
    const frame = (arranged?: string) => {
      const made = { ...(createGroupFrame({ x: -50, y: -50, width: 2000, height: 600 }, "Batman's sub-agents", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement), id: "g1" };
      return { ...made, customData: arranged ? withArrangedLayout(made.customData, arranged as never) : made.customData } as ExcalidrawElement;
    };
    const showing = (elements: readonly ExcalidrawElement[]) => rememberScene("w1", elements, {} as never, {}, []);
    const ticked = (slot: RingSlot) => petalLines(slot).filter((line) => line.marked).map((line) => line.label);
    const notes = (slot: RingSlot) => petalLines(slot).map((line) => line.note);
    const viaTerminal = ARCS.terminal.find((slot) => slot.short === "arrange")!;
    const dropRobin = () => {
      const { robin: _robin, ...rest } = nodesStore.getState().nodes;
      nodesStore.setState({ nodes: rest });
    };
    try {
      // Batman's family, each right of who opened it: the tree ticked, and says so; Grid is the canvas's.
      showing([terminal("batman", 0), terminal("robin", 900), frame()]);
      for (const slot of [RINGS.group[5]!, viaTerminal]) {
        expect(ticked(slot)).toEqual(["Tree"]);
        expect(notes(slot)).toEqual(["the canvas's saved layout", null, null, null, null, null, "who opened whom"]);
      }
      // Laid out by its own Arrange in 2 columns: those, kept as its agents open and close.
      showing([terminal("batman", 0), terminal("robin", 900), frame("columns-2")]);
      expect(ticked(RINGS.group[5]!)).toEqual(["2 columns"]);
      expect(notes(RINGS.group[5]!)).toEqual(["the canvas's saved layout", null, null, "this group's layout", null, null, null]);
      // Agents in no family keep no layout: nothing ticked.
      dropRobin();
      showing([terminal("batman", 0), frame()]);
      expect(ticked(RINGS.group[5]!)).toEqual([]);
      // The canvas's ring still ticks the setting, the saved layout.
      expect(ticked(RINGS.canvas[5]!)).toEqual(["Grid"]);
      expect(notes(RINGS.canvas[5]!)[0]).toBe("the saved layout");
    } finally {
      forgetScene("w1");
      dropRobin();
    }
  });

  it("keeps the list of layouts for the palette's Choose a layout and Choose a group layout, which ask and arrange nothing", async () => {
    const palette: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: null, groupId: "g1" };
    const asking = (id: string) => COMMANDS.find((c) => c.id === id)!;
    expect([labelOf(asking("scene.arrangeAs"), palette), labelOf(asking("group.arrangeAs"), palette)]).toEqual(["Choose a layout", "Choose a group layout"]);
    vi.mocked(arrangeWorkspace).mockClear();
    await asking("scene.arrangeAs").run(palette);
    expect(pendingUiRequest()).toMatchObject({ kind: "arrangeMenu", workspaceId: "w1", target: { kind: "scene" } });
    await asking("group.arrangeAs").run(palette);
    expect(pendingUiRequest()).toMatchObject({ kind: "arrangeMenu", workspaceId: "w1", target: { kind: "group", id: "g1" } });
    expect(arrangeWorkspace).not.toHaveBeenCalled();
  });

  it("arranges a node's group from its More, or else the whole canvas, never Excalidraw's selection elsewhere", () => {
    const arrange = (kind: RingKind, context: CommandContext) => lineOf(ARCS[kind].find((slot) => slot.short === "arrange")!, context)!;
    // Batman stands in g1: its group, inside the frame.
    expect([arrange("terminal", ctx).command!.id, arrange("terminal", ctx).context.groupId]).toEqual(["group.arrange", "g1"]);
    // A terminal in no group, the Fleet in none: the canvas, whole.
    const loose = { ...ctx, terminalId: "nobody", groupId: undefined };
    expect([arrange("terminal", loose).command!.id, arrange("terminal", loose).context.selectionIds]).toEqual(["scene.arrange", []]);
    expect([arrange("fleet", ctx).command!.id, arrange("fleet", ctx).context.selectionIds]).toEqual(["scene.arrange", []]);
    // The ring's own context is left as it was.
    expect(ctx.selectionIds).toBeUndefined();
  });

  it("puts the default agent at the top of the canvas ring, with its icon", () => {
    agentsStore.setState({ agents: [{ id: "codex", available: true }] } as never);
    const top = lineOf(RINGS.canvas[0]!, ctx)!;
    expect([top.label, top.Icon]).toEqual(["Start Codex", AGENTS.codex.Icon]);
    agentsStore.setState({ agents: [{ id: "claude", available: true }] } as never);
  });

  it("opens no arc from a greyed wedge: the selection's Arrange with nothing selected", () => {
    const empty = { ...ctx, selectionIds: [] };
    expect([lineOf(RINGS.selection[6]!, empty)!.enabled, arcOf(RINGS.selection[6]!, empty)]).toEqual([false, null]);
  });

  it("greys the canvas ring's Fleet with what it needs while no installed CLI can run one", () => {
    const fleet = () => lineOf(RINGS.canvas.find((slot) => slot.short === "fleet")!, ctx)!;
    expect([fleet().enabled, fleet().reason]).toEqual([true, null]);
    agentsStore.setState({ agents: [{ id: "claude", available: false }, { id: "codex", available: false }], loaded: true } as never);
    expect([fleet().enabled, fleet().reason]).toEqual([false, "Needs a CLI that runs Fleets: Claude or Codex"]);
    agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true } as never);
  });

  it("greys what cannot run, with its reason, and marks what ends something", () => {
    const copy = lineOf(ARCS.terminal[0]!, ctx)!;
    expect([copy.label, copy.enabled, copy.reason]).toEqual(["Copy", false, "nothing selected"]);
    const stop = lineOf(ARCS.terminal[1]!, ctx)!;
    // Not running: it says so, where it used to be greyed in silence.
    expect([stop.label, stop.enabled, stop.reason]).toEqual(["Stop the process", false, "not running"]);
    expect(lineOf(RINGS.terminal[4]!, ctx)!.danger).toBe(true);
  });

  // F-50: a greyed chip says why in the hub, pointed at or reached by the arrows: so none is greyed in silence.
  it("says why on every greyed chip of every ring and of its More arc, with each command's own words where it has them", () => {
    for (const kind of KINDS) {
      const lines = [...ringLines(kind, ctx), ...arcLines(kind, ctx)];
      for (const line of lines) if (line && !line.enabled) expect(line.reason, `${kind}: ${line.label}`).not.toBeNull();
    }
    // Pause on a terminal that is not running, Leave the group outside a group (the fixture's terminal stands in one): their own words.
    const pause = lineOf(RINGS.terminal[6]!, ctx)!;
    expect([pause.label, pause.enabled, pause.reason]).toEqual(["Pause", false, "not running"]);
    for (const id of ["terminal.leaveGroup", "fleet.leaveGroup"]) expect(COMMANDS.find((c) => c.id === id)!.unavailable!(ctx), id).toBe("not in a group");
  });

  it("says the generic words for a command with none of its own, rather than nothing", () => {
    const bare: RingSlot = { command: { id: "x.bare", label: "Bare", section: "x", keywords: [], available: () => false, run: () => undefined }, short: "copy", icon: RINGS.terminal[0]!.icon };
    const line = lineOf(bare, ctx)!;
    expect([line.enabled, line.reason]).toEqual([false, "not available here"]);
  });
});

describe("the wedges' short names", () => {
  const shorts = (kind: RingKind) => ringLines(kind, ctx).map((line) => line!.short);
  const arcShorts = (kind: RingKind) => arcLines(kind, ctx).map((line) => line!.short);
  const petalShorts = () => {
    agentsStore.setState({ agents: (["claude", "codex", "gemini", "qwen", "cursor", "opencode", "aider", "ollama", "shell", "custom"] as const).map((id) => ({ id, available: true })) } as never);
    const names = [...petalLines(RINGS.canvas[5]!), ...petalLines(RINGS.canvas[6]!)].map((line) => line.short);
    agentsStore.setState({ agents: [{ id: "claude", available: true }] } as never);
    return names;
  };

  it("names each wedge in a word or two, clockwise from the top", () => {
    expect(shorts("canvas")).toEqual(["Claude", "Terminal", "In folder", "Fleet", "Paste", "Arrange", "Other agent", "Board"]);
    expect(shorts("terminal")).toEqual(["Review", "Paste", "Rename", "Restart", "Close", "Note", "Pause", "More"]);
    expect(shorts("group")).toEqual(["Add agent", "Rename", "Link Fleet", "Pause", "Close", "Arrange", "Resume", "More"]);
    expect(shorts("fleet")).toEqual(["Write", "Rename", "Close", "Link", "Paste", "Note", "More"]);
    expect(shorts("selection")).toEqual(["Copy", "Paste", "Duplicate", "To front", "Delete", "To back", "Arrange", "More"]);
  });

  it("names each wedge of the arcs the same way", () => {
    expect(arcShorts("canvas")).toEqual([]);
    expect(arcShorts("terminal")).toEqual(["Copy", "Stop", "Duplicate", "Leave group", "Arrange", "To a chat"]);
    expect(arcShorts("group")).toEqual(["Ungroup", "Fold", "Zoom"]);
    expect(arcShorts("fleet")).toEqual(["Arrange", "Leave group"]);
    expect(arcShorts("selection")).toEqual(["Lock", "Options"]);
  });

  it("keeps every name short enough for its wedge: at most 11 letters, no ellipsis", () => {
    for (const kind of KINDS) {
      for (const name of [...shorts(kind), ...arcShorts(kind), ...petalShorts()]) {
        expect(name.length, name).toBeLessThanOrEqual(11);
        expect(name, name).not.toMatch(/…|\.\.\./);
      }
    }
  });

  it("follows the moment: the launches name their agent, the first word of it", () => {
    const launches = () => shorts("canvas").slice(0, 2);
    agentsStore.setState({ agents: [{ id: "codex", available: true }] } as never);
    expect(launches()).toEqual(["Codex", "Terminal"]);
    agentsStore.setState({ agents: [{ id: "shell", available: true }, { id: "qwen", available: true }] } as never);
    // Any installed CLI is the Default agent before the Shell is (D-6): the Shell takes the second place.
    expect([launches(), lineOf(RINGS.canvas[1]!, ctx)!.label]).toEqual([["Qwen", "Terminal"], "Start Terminal"]);
    agentsStore.setState({ agents: [{ id: "shell", available: true }] } as never);
    expect([launches(), lineOf(RINGS.canvas[1]!, ctx)!.label]).toEqual([["Terminal", "Custom"], "Start a custom agent"]);
    agentsStore.setState({ agents: [{ id: "claude", available: true }] } as never);
  });

  it("follows the moment: Fold or Unfold", () => {
    const fold = () => lineOf(ARCS.group[1]!, ctx)!;
    expect([fold().label, fold().short]).toEqual(["Fold the group", "Fold"]);
    const frames = canvasStore.getState().frames;
    canvasStore.setState({ frames: [{ ...frames[0], group: { role: "backend", pantheon: "egypt", folded: true } }] });
    expect([fold().label, fold().short]).toEqual(["Unfold the group", "Unfold"]);
    canvasStore.setState({ frames });
  });

  it("follows the moment: Pause or Resume, Lock or Unlock", () => {
    terminalStatusStore.getState().set("batman", { state: "running" });
    expect(lineOf(RINGS.terminal[6]!, ctx)!.short).toBe("Resume");
    agentActivityStore.setState({ activities: { batman: { activity: "working" } } } as never);
    expect(lineOf(RINGS.terminal[6]!, ctx)!.short).toBe("Pause");
    agentActivityStore.setState({ activities: {} } as never);
    terminalStatusStore.getState().set("batman", { state: "stopped" });
    const lock = () => lineOf(ARCS.selection[0]!, ctx)!;
    const api = (locked: boolean) =>
      ({ getSceneElements: () => [{ id: "r1", locked }], getAppState: () => ({ selectedElementIds: { r1: true } }) }) as unknown as ExcalidrawImperativeAPI;
    canvasStore.setState({ api: api(false) });
    expect([lock().label, lock().short]).toEqual(["Lock", "Lock"]);
    canvasStore.setState({ api: api(true) });
    expect([lock().label, lock().short]).toEqual(["Unlock", "Unlock"]);
    canvasStore.setState({ api: null });
  });
});

describe("the selection ring with terminals selected", () => {
  const node = (id: string, fields: Record<string, unknown> = {}) => ({ id, type: "embeddable", isDeleted: false, frameId: null, y: 0, width: 720, height: 440, customData: { kind: "terminal" }, ...fields });
  const scene = [node("a", { x: 0 }), node("b", { x: 800 }), node("c", { x: 5000, frameId: "g1" }), { id: "r1", type: "rectangle", isDeleted: false, frameId: null }];
  const selecting = (selected: Record<string, boolean>) =>
    canvasStore.setState({ api: { getSceneElements: () => scene, getAppState: () => ({ selectedElementIds: selected }) } as unknown as ExcalidrawImperativeAPI });
  const second = (context: CommandContext = ctx) => lineOf(RINGS.selection[1]!, context)!;
  afterAll(() => canvasStore.setState({ api: null }));

  it("offers Group in Paste's place, still 8 wedges", () => {
    selecting({ a: true, b: true });
    expect(wedgeCountOf("selection")).toBe(8);
    expect([second().label, second().short, second().Icon, second().enabled]).toEqual(["Group selection", "Group", Group, true]);
    expect(labels("selection")).toEqual(["Copy", "Group selection", "Duplicate", "Bring to front", "Delete", "Send to back", "Arrange the selection", "More"]);
  });

  it("keeps Paste with a drawing, or a single terminal, selected; a terminal with a drawing groups", () => {
    selecting({ r1: true });
    expect([second().label, second().Icon]).toEqual(["Paste", ClipboardPaste]);
    selecting({ a: true });
    expect(second().label).toBe("Paste");
    selecting({ a: true, r1: true });
    expect(second().label).toBe("Group selection");
  });

  it("greys Group, and says why, when a terminal is already in a group", () => {
    selecting({ a: true, c: true });
    expect([second().label, second().enabled, second().reason]).toEqual(["Group selection", false, "something selected is already in a group or a frame"]);
  });

  it("follows the ring's own selection, not Excalidraw's (the press has not been committed)", () => {
    selecting({ r1: true });
    expect(second({ ...ctx, selectionIds: ["a", "b"] }).label).toBe("Group selection");
    expect(second({ ...ctx, selectionIds: ["r1"] }).label).toBe("Paste");
  });
});

describe("the selection ring's Ungroup", () => {
  const info = { kind: "group", role: "general", pantheon: "egyptian" };
  const node = (id: string, frameId: string | null, kind = "terminal") => ({ id, type: "embeddable", isDeleted: false, frameId, groupIds: [], x: 0, y: 0, width: 720, height: 440, customData: { kind } });
  const frame = (id: string) => ({ id, type: "frame", isDeleted: false, frameId: null, groupIds: [], x: 0, y: 0, width: 2000, height: 900, customData: { dummyplane: info } });
  const shape = (id: string, groupIds: string[]) => ({ id, type: "rectangle", isDeleted: false, frameId: null, groupIds, x: 0, y: 0, width: 10, height: 10 });
  const scene = [frame("g1"), node("a", "g1"), node("b", "g1"), frame("g2"), node("c", "g2"), { ...node("loose", null), x: 10000 }, { ...node("free", null), x: 11000 }, shape("r1", ["s1"]), shape("r2", ["s1"]), shape("r3", []), node("note", "g1", "note"), node("chef", "g1", toStoredKind("fleet"))];
  const selecting = (...ids: string[]) =>
    canvasStore.setState({
      api: { getSceneElements: () => scene, getAppState: () => ({ selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) }) } as unknown as ExcalidrawImperativeAPI,
    });
  const second = () => lineOf(RINGS.selection[1]!, ctx)!;
  const seen = () => [second().label, second().short, second().Icon, second().enabled, second().reason];
  afterAll(() => canvasStore.setState({ api: null }));

  it("offers Ungroup, with its own name and icon, for a group's frame or its members", () => {
    for (const ids of [["a", "b"], ["g1"], ["g1", "a", "b"]]) {
      selecting(...ids);
      expect(seen(), ids.join()).toEqual(["Ungroup selection", "Ungroup", UngroupIcon, true, null]);
    }
  });

  it("offers Ungroup for Excalidraw's groups of drawings, with no terminal selected", () => {
    selecting("r1", "r2");
    expect(seen()).toEqual(["Ungroup selection", "Ungroup", UngroupIcon, true, null]);
  });

  it("counts a group's terminals and a Fleet in its frame as members, never a quick note that sits there", () => {
    // A note has no ring of its own: a right-click on it opens the selection's, which must not dissolve its group.
    selecting("note");
    expect([second().label, second().Icon]).toEqual(["Paste", ClipboardPaste]);
    selecting("chef");
    expect(seen()).toEqual(["Ungroup selection", "Ungroup", UngroupIcon, true, null]);
    // With members, it is not outside the group either.
    selecting("a", "note");
    expect(seen()).toEqual(["Ungroup selection", "Ungroup", UngroupIcon, true, null]);
  });

  it("greys the selection's Arrange for drawings alone, which Arrange leaves where they are, and offers it with a node", () => {
    const arrange = (...ids: string[]) => lineOf(RINGS.selection[6]!, { ...ctx, selectionIds: ids })!;
    selecting();
    expect([arrange("r1", "r2").short, arrange("r1", "r2").enabled, arrange("r1", "r2").reason]).toEqual(["Arrange", false, "drawings stay where they are"]);
    expect([arrange("loose", "free").enabled, arrange("loose", "free").reason]).toEqual([true, null]);
    expect(arrange("note", "a").enabled).toBe(true);
    // Greyed, it opens no arc of layouts either.
    expect(arcOf(RINGS.selection[6]!, { ...ctx, selectionIds: ["r1", "r2"] })).toBeNull();
    expect(arcOf(RINGS.selection[6]!, { ...ctx, selectionIds: ["loose", "free"] })!.slots).toHaveLength(7);
  });

  it("greys Ungroup, and says why, for a selection past the group's frame; across two groups, Group makes a group of them", () => {
    selecting("a", "c");
    expect(seen()).toEqual(["Group selection", "Group", Group, true, null]);
    selecting("a", "loose");
    expect(seen()).toEqual(["Ungroup selection", "Ungroup", UngroupIcon, false, "something outside the group is selected"]);
    selecting("g1", "r1", "r2");
    expect(second().reason).toBe("something outside the group is selected");
  });

  it("gives the place to a Group that can run rather than to a greyed Ungroup: loose terminals selected with a Fleet that sits in a group", () => {
    // The Fleet is its group's member, so Ungroup is there, greyed (the terminals are outside); it is no terminal, so the two group all the same.
    selecting("loose", "free", "chef");
    expect(seen()).toEqual(["Group selection", "Group", Group, true, null]);
    // Neither can run: Ungroup keeps the place, with its reason.
    selecting("loose", "free", "a");
    expect(seen()).toEqual(["Ungroup selection", "Ungroup", UngroupIcon, false, "something outside the group is selected"]);
  });

  it("keeps Group for loose terminals, drawings or not, and for a lone terminal with drawings; Paste for a drawing in no group", () => {
    selecting("loose", "free");
    expect(seen()).toEqual(["Group selection", "Group", Group, true, null]);
    selecting("loose", "free", "r1", "r2");
    expect(second().label).toBe("Group selection");
    selecting("r3");
    expect([second().label, second().Icon]).toEqual(["Paste", ClipboardPaste]);
    selecting("loose", "r1", "r2");
    expect(second().label).toBe("Group selection");
  });

  it("moves nothing else in the rings: only the second place of the selection ring changes", () => {
    const around = () => RINGS.selection.map((slot) => lineOf(slot, ctx)!.label).filter((_, i) => i !== 1);
    const others = () => (["canvas", "terminal", "group", "fleet"] as const).map((kind) => labels(kind));
    selecting("r3");
    const [before, othersBefore] = [around(), others()];
    for (const ids of [["a", "b"], ["r1", "r2"], ["a", "c"], ["loose", "free"]]) {
      selecting(...ids);
      expect(around(), ids.join()).toEqual(before);
      expect(others(), ids.join()).toEqual(othersBefore);
    }
  });
});

describe("the canvas ring when the default agent is the Shell", () => {
  it("does not offer « Start Terminal » twice: its second place goes to another agent, else to the custom one", () => {
    const canvas = () => RINGS.canvas.map((slot) => lineOf(slot, ctx)!.label);
    // An installed CLI is the Default agent, the Shell second.
    agentsStore.setState({ agents: [{ id: "shell", available: true }, { id: "gemini", available: true }] } as never);
    expect(canvas()[0]).toBe("Start Gemini");
    expect(canvas()[1]).toBe("Start Terminal");
    // Ollama starts with a model: it is no Default agent, so the Shell is, and the second place cannot be Ollama's.
    agentsStore.setState({ agents: [{ id: "shell", available: true }, { id: "ollama", available: true }] } as never);
    expect(canvas().filter((label) => label === "Start Terminal")).toHaveLength(1);
    expect(canvas()[1]).toBe("Start a custom agent");
    agentsStore.setState({ agents: [{ id: "shell", available: true }] } as never);
    expect(canvas().filter((label) => label === "Start Terminal")).toHaveLength(1);
    expect(canvas()[1]).not.toBe("Start Terminal");
    agentsStore.setState({ agents: [{ id: "claude", available: true }] } as never);
    expect(canvas()[1]).toBe("Start Terminal");
  });
});

describe("the canvas ring's « In folder » (plan folders)", () => {
  it("starts a terminal in a folder to pick, after the two agents and within the 8 places", () => {
    const place = RINGS.canvas.findIndex((slot) => slot.command === "agent.inFolder");
    expect(place).toBe(2);
    const line = lineOf(RINGS.canvas[place]!, ctx)!;
    expect([line.label, line.short, line.enabled]).toEqual(["New terminal in a folder", "In folder", true]);
    expect(RINGS.canvas.length).toBeLessThanOrEqual(8);
  });
});

describe("the canvas ring's Other agent", () => {
  const other = () => RINGS.canvas[6]!;
  const agents = (...ids: string[]) => agentsStore.setState({ loaded: true, agents: ids.map((id) => ({ id, available: true })) } as never);
  afterAll(() => agentsStore.setState({ agents: [{ id: "claude", available: true }] } as never));

  it("opens an arc of the agents its list offers, in its order, the Shell left out, the default one marked", () => {
    agents("shell", "custom", "gemini", "codex", "claude", "qwen");
    expect(lineOf(other(), ctx)).toMatchObject({ label: "Start another agent", short: "Other agent", opens: true, enabled: true });
    const lines = petalLines(other());
    expect(lines.map((line) => line.label)).toEqual(["Claude", "Codex", "Gemini", "Qwen Code", "Custom"]);
    expect(lines.map((line) => line.short)).toEqual(["Claude", "Codex", "Gemini", "Qwen", "Custom"]);
    expect(lines.map((line) => line.Icon)).toEqual([AGENTS.claude.Icon, AGENTS.codex.Icon, AGENTS.gemini.Icon, AGENTS.qwen.Icon, AGENTS.custom.Icon]);
    expect(lines.filter((line) => line.marked).map((line) => line.label)).toEqual(["Claude"]);
    // The list's word under Gemini, whose deletes nothing guards, and the default agent's.
    expect(lines.map((line) => line.note)).toEqual(["the default agent", null, "Not guarded: recursive deletes outside the worktree are not blocked", null, null]);
    expect(lines.every((line) => line.enabled && !line.opens)).toBe(true);
  });

  it("starts the agent picked at the ring's press point, by the list's routine: Custom and Ollama open the ＋ menu's view for them", async () => {
    agents("claude", "codex", "ollama", "custom");
    const at = { ...ctx, at: { x: 40, y: 60 } };
    const lines = petalLines(other(), at);
    expect(lines.map((line) => line.label)).toEqual(["Claude", "Codex", "Ollama", "Custom"]);
    vi.mocked(launchAt).mockClear();
    await lines[1]!.command!.run(lines[1]!.context);
    expect(launchAt).toHaveBeenLastCalledWith("codex", { x: 40, y: 60 });
    await lines[2]!.command!.run(lines[2]!.context);
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: "ollama", at: { x: 40, y: 60 } });
    await lines[3]!.command!.run(lines[3]!.context);
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: "options", at: { x: 40, y: 60 } });
    expect(launchAt).toHaveBeenCalledTimes(1);
  });

  it("says so when no agent of a program was found: a greyed wedge first, with where to install one; alone when the look found nothing, the chip says it", () => {
    agents("shell", "custom");
    const lines = petalLines(other());
    expect(lines.map((line) => [line.label, line.short, line.enabled, line.reason])).toEqual([
      ["No agent found", "No agent", false, "Install one from Add to canvas"],
      ["Custom", "Custom", true, null],
    ]);
    // Alone, it is a level of one entry: no choice, so the chip is greyed with that entry's reason, and opens none.
    agents();
    expect(lineOf(other(), ctx)).toMatchObject({ opens: false, enabled: false, reason: "Install one from Add to canvas" });
    expect(arcOf(other(), ctx)).toBeNull();
  });
});

describe("one name per action", () => {
  /** The words of a name, lower case, without the filler. */
  const wordsOf = (text: string) => text.toLowerCase().replace(/[…'’]/g, " ").split(/[^a-z0-9]+/).filter((word) => word && !["a", "an", "the", "to", "of", "on", "this"].includes(word));
  const lines = () =>
    (Object.keys(RINGS) as RingKind[]).flatMap((kind) =>
      [...ringLines(kind, ctx), ...arcLines(kind, ctx)].flatMap((line) => (line && !line.more ? [{ kind, line }] : [])),
    );

  it("gives each ring word the verb or the noun of its action's full name", () => {
    const apart = lines()
      .filter(({ line }) => !wordsOf(line.short).some((word) => wordsOf(line.label).includes(word)))
      .map(({ kind, line }) => `${kind}: ${line.short} / ${line.label}`);
    expect(apart).toEqual([]);
  });

  it("says leaving a group, linking a Fleet and the quick note the same way in the ring, the menus and the palette", () => {
    const named = (id: string) => labelOf(COMMANDS.find((c) => c.id === id)!, ctx);
    expect([named("terminal.leaveGroup"), named("fleet.leaveGroup")]).toEqual(["Leave the group", "Leave the group"]);
    expect(named("group.linkFleet")).toBe("Link a Fleet");
    expect([named("terminal.note"), named("fleet.note")]).toEqual(["Quick note", "Quick note"]);
    expect(named("fleet.remove")).toBe("Close the Fleet");
  });
});
