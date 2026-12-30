// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { agentsStore } from "@/agents/agentsStore";
import { COMMANDS } from "@/commands/registry";
import { RINGS, type RingKind } from "@/radial/rings";
import { keysOf, LIST_MENUS, menuDef, MENU_IDS, RING_MENUS, RING_PLACES, slotKey } from "./menus";

vi.mock("@excalidraw/excalidraw", () => ({}));

/** Entries that are no command of the registry: a block of a menu (its own component), or a ring's dynamic slot. */
const BLOCKS = new Set([
  "launch.default",
  "launch.second",
  "terminal.pauseResume",
  "terminal.arrange",
  "fleet.arrange",
  "selection.grouping",
  "terminal.restart",
  "terminal.model",
  "chat.newOnBranch",
  "chat.inList",
  "router.follow",
  "group.speciality",
  "group.pantheon",
  "agent.install",
  "agent.presets",
  "studio.markdown",
  "gear.theme",
  "gear.autoArrange",
  "gear.followWaiting",
  "gear.nativeNotifications",
  "gear.modelRouter",
  "gear.allSettings",
]);

describe("the ten menus", () => {
  it("are the five rings and the five lists, each with a definition", () => {
    expect([...RING_MENUS, ...LIST_MENUS]).toEqual([...MENU_IDS]);
    for (const id of MENU_IDS) expect(menuDef(id).id).toBe(id);
  });

  it("derive each ring from RINGS: its first level and its More, every slot keyed, none moved", () => {
    const kinds: Record<string, RingKind> = { "ring.canvas": "canvas", "ring.terminal": "terminal", "ring.group": "group", "ring.fleet": "fleet", "ring.selection": "selection" };
    for (const id of RING_MENUS) {
      const def = menuDef(id);
      const slots = RINGS[kinds[id]];
      // Every slot but More has a key; the places of RINGS are the order of the default.
      const keyed = slots.flatMap((slot) => slotKey(slot) ?? []);
      expect(def.ring, id).toEqual(keyed);
      expect(def.ring.length + (def.more.length ? 1 : 0), id).toBeLessThanOrEqual(RING_PLACES);
    }
    expect(menuDef("ring.terminal").ring[0]).toBe("terminal.review");
    expect(menuDef("ring.terminal").more).toEqual(["terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange", "terminal.addToChat"]);
    expect(menuDef("ring.canvas").more).toEqual([]);
  });

  it("have unique keys in each menu", () => {
    agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }] } as never);
    for (const id of MENU_IDS) {
      const def = menuDef(id);
      const keys = [...def.ring, ...def.more, ...def.sections.flatMap((s) => s.keys), ...def.pool.map((p) => p.key)];
      expect(new Set(keys).size, id).toBe(keys.length);
    }
  });

  it("hold only commands of the registry or blocks they declare", () => {
    agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }] } as never);
    const known = new Set(COMMANDS.map((c) => c.id));
    for (const id of MENU_IDS) {
      for (const key of keysOf(menuDef(id))) {
        // The ＋ menu's agent rows are the launch commands of the agents found.
        expect(known.has(key) || BLOCKS.has(key), `${id}: ${key}`).toBe(true);
      }
    }
  });

  it("lock four rows, each with a reason of twelve words or fewer", () => {
    const locks = MENU_IDS.flatMap((id) => Object.entries(menuDef(id).locks));
    expect(locks.map(([key]) => key).sort()).toEqual(["agent.install", "gear.allSettings", "group.close", "terminal.stop"]);
    for (const [key, reason] of locks) expect(reason.split(/\s+/).length, key).toBeLessThanOrEqual(12);
    // A lock names an entry the menu holds.
    for (const id of MENU_IDS) for (const key of Object.keys(menuDef(id).locks)) expect(keysOf(menuDef(id))).toContain(key);
  });

  it("offer the canvas ring the commands it may also hold, each a command of the registry", () => {
    const known = new Set(COMMANDS.map((c) => c.id));
    agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }, { id: "shell", available: true }] } as never);
    const pool = menuDef("ring.canvas").pool.map((p) => p.key);
    // The launch of each agent found on this machine, but the Shell's: a Codex person puts Codex and Claude both on the ring.
    expect(pool).toEqual(["agent.console", "canvas.overview", "agent.launch.claude", "agent.launch.codex"]);
    for (const key of pool) expect(known.has(key), key).toBe(true);
    // A launch pinned in a saved layout is read back whether or not its agent is found now.
    expect(keysOf(menuDef("ring.canvas"))).toContain("agent.launch.gemini");
  });
});
