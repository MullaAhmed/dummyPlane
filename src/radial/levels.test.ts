// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command, CommandContext } from "@/commands/command";
import { ICONS } from "@/commands/icons";
import { agentsStore } from "@/agents/agentsStore";
import { arrangeAs } from "@/agents/arrangeAs";
import { backOrClose, closeArc, openArc, pointTo } from "./arc";
import { chooseSlot } from "./choose";
import { openRadial, radialStore } from "./radialState";
import { lineOf, RINGS, soleEntry, type RingSlot } from "./rings";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/arrangeAs", () => ({ arrangeAs: vi.fn() }));

const ctx: CommandContext = { project: true, workspaceId: "w1", terminalCount: 0, terminalId: null, at: { x: 10, y: 10 } };
const ring = () => radialStore.getState().ring!;
const open = () =>
  openRadial({ kind: "canvas", client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { ...ctx }, pressed: false, sliding: false, hovered: null });
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

const command = (id: string, extra: Partial<Command> = {}): Command => ({ id, label: id, section: "", keywords: [], available: () => true, run: vi.fn(), ...extra });
const entry = (id: string, extra: Partial<Command> = {}): RingSlot => ({ command: command(id, extra), short: () => id, icon: ICONS.more });
const withLevel = (entries: readonly RingSlot[], extra: Partial<RingSlot> = {}): RingSlot => ({ command: command("parent"), short: () => "Parent", icon: ICONS.more, arc: () => entries, ...extra });

beforeEach(() => {
  vi.mocked(arrangeAs).mockClear();
  agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true } as never);
  radialStore.setState({ ring: null });
});
afterEach(() => vi.restoreAllMocks());

describe("the one-entry rule", () => {
  it("opens a level of two entries or more, and none for one: the chip is that entry", () => {
    expect(lineOf(withLevel([entry("a"), entry("b")]), ctx)).toMatchObject({ opens: true, enabled: true });
    expect(lineOf(withLevel([entry("a")]), ctx)).toMatchObject({ opens: false, enabled: true });
    expect(soleEntry(withLevel([entry("a")]), ctx)?.slot.command).toMatchObject({ id: "a" });
    expect(soleEntry(withLevel([entry("a"), entry("b")]), ctx)).toBeNull();
    expect(soleEntry(withLevel([]), ctx)).toBeNull();
  });

  it("counts a greyed entry: a lone one greys the chip with its reason", () => {
    const line = lineOf(withLevel([entry("a", { disabled: () => "no agent found" })]), ctx);
    expect(line).toMatchObject({ opens: false, enabled: false, reason: "no agent found" });
  });

  it("waits while its first look is not over: what it lists is not final", () => {
    const waiting = withLevel([entry("a")], { waiting: () => true });
    expect(lineOf(waiting, ctx)).toMatchObject({ opens: true, enabled: true });
    expect(soleEntry(waiting, ctx)).toBeNull();
  });

  it("makes a click on the chip run its one entry, and no level opens", async () => {
    const layouts = RINGS.canvas[5]!;
    const run = vi.fn();
    vi.spyOn(layouts, "arc").mockReturnValue([entry("only", { run })]);
    open();
    expect(lineOf(layouts, ctx)?.opens).toBe(false);
    chooseSlot(5, { at: { x: 200, y: 400 } });
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("a level opened by the pointer", () => {
  it("starts unarmed under it: a click, a second click at once and a release choose nothing until the pointer moves", async () => {
    open();
    // The click on Arrange (place 5): the level's place there is « 3 columns ».
    chooseSlot(5, { at: { x: 220, y: 380 } });
    expect(ring().arc).toMatchObject({ slot: 5, under: { x: 220, y: 380 } });
    expect(ring().arc!.slots).toHaveLength(7);
    chooseSlot(4, { at: { x: 222, y: 380 } });
    expect(ring().arc!.label).toBe("Arrange");
    pointTo(4, { x: 224, y: 381 });
    expect([ring().item ?? null, ring().arc!.under ?? null]).not.toEqual([4, null]);
    chooseSlot(4);
    await nextFrame();
    expect(arrangeAs).not.toHaveBeenCalled();
    // Past 6 px from where it stood, the place under the pointer lights and a click chooses it.
    pointTo(4, { x: 240, y: 380 });
    expect([ring().item, ring().arc!.under ?? null]).toEqual([4, null]);
    chooseSlot(4);
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    expect(arrangeAs).toHaveBeenCalledTimes(1);
  });

  it("is armed from the start when the keyboard opens it, its first place pointed", () => {
    open();
    chooseSlot(5, { keyboard: true });
    expect(ring().arc).toMatchObject({ under: null });
    expect(ring().item).toBe(0);
  });

  it("points at nothing over the hub, and at the place under the pointer once it has moved", () => {
    open();
    chooseSlot(5, { keyboard: true });
    pointTo(null, { x: 300, y: 310 });
    expect(ring().item ?? null).toBeNull();
    pointTo(3, { x: 400, y: 400 });
    expect(ring().item).toBe(3);
  });
});

describe("back", () => {
  it("takes a level of a level back step by step, the place it opened from pointed by the keyboard only", () => {
    radialStore.setState({ ring: null });
    openRadial({ kind: "terminal", client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { ...ctx, terminalId: "batman" }, pressed: false, sliding: false, hovered: 7 });
    openArc({ keyboard: true });
    openArc({ from: { item: 4 }, keyboard: true });
    expect([ring().arc?.label, ring().arc?.parent?.item]).toEqual(["Arrange", 4]);
    closeArc({ keyboard: true });
    expect([ring().arc?.label, ring().item, ring().hovered]).toEqual(["More", 4, 7]);
    // By the hub (the pointer is on it), nothing is pointed at when the ring comes back.
    backOrClose();
    expect([ring().arc, ring().item, ring().hovered]).toEqual([null, null, null]);
    backOrClose();
    expect(radialStore.getState().ring).toBeNull();
  });
});

describe("the one-entry rule through More and one level deep", () => {
  it("makes a More that holds a lone Arrange open Arrange's layouts: the chip says it opens", () => {
    const more = RINGS.terminal[7]!;
    vi.spyOn(more, "arc").mockReturnValue([RINGS.canvas[5]!]);
    const line = lineOf(more, { ...ctx, terminalId: "batman" });
    expect(line).toMatchObject({ opens: true, enabled: true, more: true });
    expect(lineOf(RINGS.canvas[5]!, ctx)?.opens).toBe(true);
  });

  it("greys a More that holds one greyed entry with that entry's reason, and a click leaves the ring open", () => {
    const more = RINGS.terminal[7]!;
    vi.spyOn(more, "arc").mockReturnValue([entry("lone", { disabled: () => "nothing selected" })]);
    expect(lineOf(more, { ...ctx, terminalId: "batman" })).toMatchObject({ opens: false, enabled: false, reason: "nothing selected" });
    openRadial({ kind: "terminal", client: { x: 300, y: 300 }, center: { x: 300, y: 300 }, context: { ...ctx, terminalId: "batman" }, pressed: false, sliding: false, hovered: 7 });
    chooseSlot(7);
    expect(radialStore.getState().ring).not.toBeNull();
    expect(ring().arc ?? null).toBeNull();
  });
});
