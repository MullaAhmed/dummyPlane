import { agentsStore } from "@/agents/agentsStore";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { launchOrder } from "@/agents/catalog";
import { messages } from "@/i18n";
import { moreSlotOf, RINGS, type RingKind, type RingSlot } from "@/radial/rings";
import { menusMessages } from "./messages";

/**
 * The menus a person can arrange (Settings > Menus): the five rings and the five lists. Each has a default, which is
 * code (the rings' from `RINGS`, the lists' below), and a layout the person saved, which is only changes by key: layouts
 * never name a position, so a default that moves under them (a new command, a reordered row) is merged, not overwritten
 * (./menuLayout.ts).
 */
export type MenuId = "ring.canvas" | "ring.terminal" | "ring.group" | "ring.fleet" | "ring.selection" | "menu.terminal" | "menu.fleet" | "menu.group" | "menu.add" | "menu.gear";

export const RING_MENUS: readonly MenuId[] = ["ring.canvas", "ring.terminal", "ring.group", "ring.fleet", "ring.selection"];
export const LIST_MENUS: readonly MenuId[] = ["menu.terminal", "menu.fleet", "menu.group", "menu.add", "menu.gear"];
export const MENU_IDS: readonly MenuId[] = [...RING_MENUS, ...LIST_MENUS];

/** A ring holds 8 places: 7 and More while More holds anything. */
export const RING_PLACES = 8;

/** A section of a list menu, in the order it shows, and the keys it holds by default. */
export interface MenuSection {
  readonly id: string;
  readonly keys: readonly string[];
}

export interface MenuDef {
  readonly id: MenuId;
  readonly kind: "ring" | "list";
  /** A ring: the keys of its first level, clockwise from the top (More not among them). */
  readonly ring: readonly string[];
  /** A ring: the keys of its More, clockwise. */
  readonly more: readonly string[];
  /** A list: its sections, top to bottom. */
  readonly sections: readonly MenuSection[];
  /** What the menu may hold beyond its default: the person shows it. A list's entries say the section they join. */
  readonly pool: readonly { readonly key: string; readonly section?: string }[];
  /** Entries that can be moved but never hidden, each with why. */
  readonly locks: Readonly<Record<string, string>>;
  /** Keys a saved layout may name though the menu does not offer them now (an agent not installed): never dropped on read. */
  readonly known: readonly string[];
}

/** The key a ring slot goes by: its own, else its command's id; null for More. */
export function slotKey(slot: RingSlot): string | null {
  if (slot.key) return slot.key;
  return typeof slot.command === "string" ? slot.command : null;
}

const RING_KINDS: Record<string, RingKind> = {
  "ring.canvas": "canvas",
  "ring.terminal": "terminal",
  "ring.group": "group",
  "ring.fleet": "fleet",
  "ring.selection": "selection",
};

/** Opened for a node of its own: the context a ring's More lists its slots in, read once for the default. */
const SAMPLE = { project: true, workspaceId: null, terminalCount: 1, terminalId: "sample", groupId: "sample", fleetId: "sample" } as const;

function ringDef(id: MenuId): MenuDef {
  const kind = RING_KINDS[id];
  const slots = RINGS[kind];
  const moreAt = moreSlotOf(kind);
  const keys = (list: readonly RingSlot[]) => list.flatMap((slot) => slotKey(slot) ?? []);
  return {
    id,
    kind: "ring",
    ring: keys(slots.filter((_, i) => i !== moreAt)),
    more: moreAt < 0 ? [] : keys(slots[moreAt]!.arc!({ ...SAMPLE })),
    sections: [],
    pool: ringPool(id),
    locks: {},
    // A launch pinned on the canvas ring stays good in a saved layout whether or not its agent is installed now (nor loaded yet, at boot).
    known: id === "ring.canvas" ? AGENT_IDS.filter((agent) => agent !== "shell" && agent !== "custom" && agent !== "ollama").map((agent) => `agent.launch.${agent}`) : [],
  };
}

/**
 * What a ring may also hold: the commands the person can put on it (Console, Overview, Copy link, Minimize), and
 * on the canvas ring the launch of each agent found on this machine (a Codex person puts Codex and Claude both on it).
 */
function ringPool(id: MenuId): readonly { key: string }[] {
  if (id === "ring.canvas") return [{ key: "agent.console" }, { key: "canvas.overview" }, ...installedLaunches().map((key) => ({ key }))];
  if (id === "ring.terminal") return [{ key: "terminal.copyLink" }, { key: "terminal.minimize" }];
  return [];
}

/** The launches of the agents found on this machine, but the Shell, the Custom command and Ollama (which need more than a click). */
function installedLaunches(): string[] {
  const agents = agentsStore.getState().agents ?? [];
  return launchOrder(agents)
    .filter((id) => id !== "shell" && id !== "custom" && id !== "ollama" && agents.some((a) => a.id === id && a.available))
    .map((id) => `agent.launch.${id}`);
}

/** A locked entry and its reason, read now, in the interface's language. */
const lock = (key: keyof (typeof menusMessages)["locks"]): Record<string, string> => ({ [key]: messages(menusMessages).locks[key] });

/** An agent's row of the ＋ menu: its launch, the Custom agent's being its own command. */
const launchKey = (id: AgentId) => (id === "custom" ? "agent.custom" : `agent.launch.${id}`);

/** The agents' rows of the ＋ menu: those found on this machine, in the launch order (Shell has its own row). */
function addAgentKeys(): string[] {
  const agents = agentsStore.getState().agents ?? [];
  return launchOrder(agents)
    // As the menu draws them: the agents known not to be installed are behind "Install another agent".
    .filter((id) => id !== "shell" && !agents.some((a) => a.id === id && !a.available))
    .map(launchKey);
}

export function menuDef(id: MenuId): MenuDef {
  if (id in RING_KINDS) return ringDef(id);
  const none = { ring: [], more: [], pool: [], locks: {}, known: [] } as const;
  switch (id) {
    case "menu.terminal":
      return {
        id,
        kind: "list",
        ...none,
        sections: [
          // A chat's rows are the Chat view's menu too, in this order (t3/chatMenu.ts, docs/design-system.md).
          { id: "node", keys: ["chat.find", "terminal.review", "terminal.note", "terminal.minimize"] },
          { id: "name", keys: ["terminal.rename", "terminal.duplicate", "chat.newOnBranch"] },
          { id: "list", keys: ["chat.inList"] },
          { id: "share", keys: ["terminal.copyLink", "terminal.copyDummyPlaneLink", "terminal.link", "terminal.leaveGroup"] },
          { id: "restart", keys: ["terminal.restart", "terminal.continueAsChat", "terminal.terminalView", "terminal.terminalViewRemote", "chat.redraw", "router.follow"] },
          { id: "model", keys: ["terminal.model"] },
          { id: "danger", keys: ["terminal.stop", "terminal.close"] },
        ],
        locks: lock("terminal.stop"),
      };
    case "menu.fleet":
      return {
        id,
        kind: "list",
        ...none,
        sections: [
          { id: "mission", keys: ["fleet.overnight", "fleet.board", "fleet.manager", "fleet.stop", "fleet.loops"] },
          { id: "chores", keys: ["fleet.rename", "fleet.note", "fleet.copyLink"] },
          { id: "team", keys: ["fleet.pauseAll", "fleet.resumeAll", "fleet.remoteControl"] },
          { id: "foot", keys: ["fleet.cleanUp", "fleet.leaveGroup"] },
        ],
      };
    case "menu.group":
      return {
        id,
        kind: "list",
        ...none,
        sections: [
          {
            id: "group",
            keys: ["group.addAgent", "group.arrange", "group.rename", "group.linkFleet", "group.pause", "group.resume", "group.remoteControl", "group.notes", "group.speciality", "group.pantheon"],
          },
          { id: "shape", keys: ["group.fold", "group.ungroup"] },
          { id: "danger", keys: ["group.close"] },
        ],
        locks: lock("group.close"),
      };
    case "menu.add":
      return {
        id,
        kind: "list",
        ...none,
        sections: [
          { id: "agents", keys: [...addAgentKeys(), "agent.manager", "agent.presets", "agent.install"] },
          { id: "terminals", keys: ["agent.launch.shell"] },
          // No Chat: every Claude agent is one (`@/engine/launchChat`), so its row would start what Claude's does. The palette keeps the command.
          { id: "boards", keys: ["agent.fleet", "studio.kanban", "studio.openConversation"] },
          { id: "files", keys: ["studio.markdown"] },
        ],
        locks: lock("agent.install"),
        // An agent installed since, or uninstalled: its row's key stays good in a saved layout either way.
        known: AGENT_IDS.filter((id) => id !== "shell").map(launchKey),
      };
    case "menu.gear":
      return {
        id,
        kind: "list",
        ...none,
        sections: [
          { id: "theme", keys: ["gear.theme"] },
          { id: "switches", keys: ["gear.autoArrange", "gear.followWaiting", "gear.nativeNotifications", "gear.modelRouter"] },
          { id: "settings", keys: ["gear.allSettings"] },
        ],
        locks: lock("gear.allSettings"),
      };
    default:
      throw new Error(`unknown menu ${id}`);
  }
}

/** Every key the menu may hold: its default entries and its pool. */
export function keysOf(def: MenuDef): string[] {
  return [...new Set([...def.ring, ...def.more, ...def.sections.flatMap((s) => s.keys), ...def.pool.map((p) => p.key), ...def.known])];
}
