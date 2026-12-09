import { ICONS } from "@/commands/icons";
import type { CommandContext } from "@/commands/command";
import { AGENTS } from "@/agents/catalog";
import { menuDef, slotKey, type MenuId } from "@/menus/menus";
import { menuLayoutStore, ringOf } from "@/menus/menuLayout";
import { lineOf, moreOf, RINGS, type RingKind, type RingSlot } from "./rings";

const MENUS: Record<RingKind, MenuId> = {
  canvas: "ring.canvas",
  terminal: "ring.terminal",
  group: "ring.group",
  fleet: "ring.fleet",
  selection: "ring.selection",
};

/** The menu a ring is, in Settings > Menus and in the saved layout. */
export const menuOfRing = (kind: RingKind): MenuId => MENUS[kind];

const LAUNCH = "agent.launch.";

/**
 * A slot for something a ring may also hold (its pool: Console, Compose, Overview, Copy link, Minimize, an installed agent's
 * launch), built from its command's look: a ring word and a glyph. The agent's own mark stands for its launch, as it does on
 * the canvas ring's first places. Null for a key the ring has no look for.
 */
function poolSlot(key: string): RingSlot | null {
  if (key.startsWith(LAUNCH)) {
    const agent = AGENTS[key.slice(LAUNCH.length) as keyof typeof AGENTS];
    if (!agent) return null;
    // The first word of its name ("Qwen Code" → "Qwen"), as on the ring's launches.
    return { key, command: key, short: () => agent.label.split(" ")[0]!, icon: ICONS.console, iconOf: () => agent.Icon };
  }
  switch (key) {
    case "agent.console":
      return { command: key, short: "console", icon: ICONS.console };
    case "group.compose":
      return { command: key, short: "compose", icon: ICONS.compose };
    case "canvas.overview":
      return { command: key, short: "overview", icon: ICONS.overview };
    case "terminal.copyLink":
      return { command: key, short: "copyLink", icon: ICONS.copyLink };
    case "terminal.minimize":
      return { command: key, short: "minimize", icon: ICONS.minimize };
    default:
      return null;
  }
}

/** Every slot a ring can show, by key: its own, its More's, and its pool's. */
function slotsByKey(kind: RingKind, ctx: CommandContext): Map<string, RingSlot> {
  const table = new Map<string, RingSlot>();
  const add = (slot: RingSlot) => {
    const key = slotKey(slot);
    if (key) table.set(key, slot);
  };
  for (const slot of RINGS[kind]) {
    add(slot);
    if (slot.command === null && slot.arc) slot.arc(ctx).forEach(add);
  }
  for (const { key } of menuDef(MENUS[kind]).pool) if (!table.has(key)) {
    const slot = poolSlot(key);
    if (slot) table.set(key, slot);
  }
  return table;
}

/**
 * The slots a ring shows now, clockwise from the top, More last when it holds anything: `RINGS` as the person arranged
 * it (Settings > Menus: hidden entries gone, pinned ones on the ring, the rest in More, capacity kept). `RINGS` is the default
 * and is never changed: with no saved layout this is `RINGS[kind]` itself. A slot a node cannot use (`absent`), or whose
 * command is gone, is left out before the places are laid out, so no hole is drawn and the others spread again.
 */
export function ringSlotsOf(kind: RingKind, ctx: CommandContext): readonly RingSlot[] {
  const id = MENUS[kind];
  if (!menuLayoutStore.getState().layouts[id]) {
    const slots = RINGS[kind];
    return slots.some((slot) => slot.absent?.(ctx)) ? slots.filter((slot) => !slot.absent?.(ctx)) : slots;
  }
  const layout = ringOf(id);
  const table = slotsByKey(kind, ctx);
  const present = (key: string): RingSlot[] => {
    const slot = table.get(key);
    return slot && !slot.absent?.(ctx) && lineOf(slot, ctx) ? [slot] : [];
  };
  const first = layout.ring.flatMap(present);
  const more = layout.more.flatMap(present);
  return more.length > 0 ? [...first, moreOf(more)] : first;
}

/** The ring of a menu id (`ring.terminal` → terminal); undefined for a list menu. */
export const kindOfMenu = (id: MenuId): RingKind | undefined => (Object.keys(MENUS) as RingKind[]).find((kind) => MENUS[kind] === id);

/** The slot a key stands for on a ring (its own, its More's or its pool's): for the editor's ring word and glyph. */
export function slotByKey(kind: RingKind, key: string, ctx: CommandContext): RingSlot | undefined {
  return slotsByKey(kind, ctx).get(key);
}
