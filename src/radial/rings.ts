import type { ComponentType } from "react";
import { ICONS } from "@/commands/icons";
import { labelOf, type Command, type CommandContext } from "@/commands/command";
import { selectionLocked, selectionOf } from "@/commands/catalog/drawing";
import { catalog } from "@/commands/catalog/messages";
import { COMMANDS } from "@/commands/registry";
import { agentsStore } from "@/agents/agentsStore";
import { AGENTS, defaultAgent } from "@/agents/catalog";
import { groupHolding } from "@/agents/groupHolding";
import { canvasStore } from "@/canvas/canvasStore";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { nodesStore, terminalOf } from "@/store/nodes";
import { radialMessages } from "./messages";
import { fleetTypesPending, lookForFleetTypes } from "@/fleetTypes/choice";
import { agentPetals, arrangePetals, fleetPetals, groupAgentPetals, linkFleetPetals, lookForAgents, waitingForAgents } from "./petals";

export type RingKind = "canvas" | "terminal" | "group" | "fleet" | "selection";
type Icon = ComponentType<{ className?: string }>;
type ShortName = keyof (typeof radialMessages)["short"];

export interface RingSlot {
  /**
   * The slot's stable name in a saved layout (src/menus/menus.ts), for a slot whose command is the one of the moment: its
   * command's id otherwise. Layouts are kept by key, never by position.
   */
  key?: string;
  /**
   * The registry's command, or the one of the moment ("Pause" / "Resume"); a command of its own for a wedge of an arc
   * other than More's (a layout, an agent: ./petals.ts); null for More, which only opens its arc.
   */
  command: string | Command | null | ((ctx: CommandContext) => string);
  /** The name under its icon, a word or two; or the one of the moment ("Pause" / "Resume", the agent's name). */
  short: ShortName | ((ctx: CommandContext) => string);
  icon: Icon;
  /** The icon of the moment (the default agent's, the lock's). */
  iconOf?: (ctx: CommandContext) => Icon;
  /** Ends something: its icon in red. */
  danger?: boolean;
  /** The context its command runs in, when not the ring's own (a node's Arrange: its group, or the whole canvas). */
  context?: (ctx: CommandContext) => CommandContext;
  /** Why it is greyed here, when its command could run but would not do what this ring means (the selection's Arrange). */
  reason?: (ctx: CommandContext) => string | null;
  /**
   * Its arc: the wedges it opens instead of running its command (More's commands, Arrange's layouts, Other agent's
   * agents), read as the arc opens, in the context its command would run in. A greyed wedge opens none.
   */
  arc?: (ctx: CommandContext) => readonly RingSlot[];
  /** A look its arc waits for the first time and follows when it changes what the arc lists: the agents found on this machine. */
  look?: () => { ready: boolean; done: Promise<unknown> };
  /**
   * Not drawn at all for a node whose agent lacks what it needs (a capability: "no dead control"): the ring leaves it out
   * before it lays out its places, and spreads the others again. No slot declares it until a capability table says which.
   */
  absent?: (ctx: CommandContext) => boolean;
  /** Its first look is not over (no agent has been listed yet): what its arc lists is not final, so the one-entry rule waits. Reads, never looks. */
  waiting?: () => boolean;
  /** Marked among the wedges of its arc, as its list ticks it: the saved layout, the default agent. */
  marked?: (ctx: CommandContext) => boolean;
  /** A word under its full name in the hub that is no reason, for it still runs: the saved layout, an agent whose deletes nothing guards. */
  note?: (ctx: CommandContext) => string | null;
}

/** More: the last wedge of a ring that has no room for everything. It opens its arc, `arc`, and runs nothing itself. */
export const moreOf = (arc: readonly RingSlot[]): RingSlot => ({ command: null, short: "more", icon: ICONS.more, arc: () => arc });

const defaultLaunch = () => `agent.launch.${defaultAgent(agentsStore.getState().agents)}`;
/** The second place of the canvas ring: the Shell, unless it is already the default agent (then another agent, else the custom one). */
function secondLaunch(): string {
  const agents = agentsStore.getState().agents;
  if (defaultAgent(agents) !== "shell") return "agent.launch.shell";
  const other = agents.find((a) => a.available && a.id !== "shell" && a.id !== "ollama");
  return other ? `agent.launch.${other.id}` : "agent.custom";
}
const LAUNCH_PREFIX = "agent.launch.";
const agentIconOf = (id: string): Icon =>
  id.startsWith(LAUNCH_PREFIX) && id !== `${LAUNCH_PREFIX}shell` ? AGENTS[id.slice(LAUNCH_PREFIX.length) as keyof typeof AGENTS].Icon : ICONS.console;
/**
 * A launch's short name is the agent's own ("Claude", "Shell"; the custom agent's, "Custom"), its
 * first word only ("Qwen Code" → "Qwen"): two words cross the edge of a wedge at the side.
 */
function agentNameOf(id: string): string {
  const name = id.startsWith(LAUNCH_PREFIX) ? AGENTS[id.slice(LAUNCH_PREFIX.length) as keyof typeof AGENTS].label : AGENTS.custom.label;
  return name.split(" ")[0];
}
const isChat = (ctx: CommandContext) => (ctx.terminalId ? terminalOf(nodesStore.getState().nodes[ctx.terminalId])?.engine !== undefined : false);
const resumes = (ctx: CommandContext) => COMMANDS.find((c) => c.id === "terminal.resume")?.available(ctx) ?? false;
/**
 * Two terminals or more are selected: "Group" takes the place of "Paste" in the selection ring;
 * a group's frame or members, or Excalidraw's groups of drawings: "Ungroup". Paste is dead there
 * anyway: it refuses to paste over a node (bridges.ts), and Ctrl+V and the canvas ring still paste.
 */
type Grouping = "ungroup" | "group" | "paste";
/** How a grouping command stands for the selection: it can run, it shows greyed with its reason, or it is not offered. */
function standing(id: string, ctx: CommandContext): "runs" | "greyed" | null {
  const command = COMMANDS.find((c) => c.id === id);
  if (!command?.available(ctx)) return null;
  return command.disabled?.(ctx) ? "greyed" : "runs";
}
/**
 * "Ungroup" comes first: a group's frame or members also make Group available, greyed ("a terminal
 * is already in a group"). But a greyed Ungroup never hides a Group that can run (loose terminals
 * selected with a Fleet that sits in a group: the Fleet is no terminal, the two group all the same).
 */
function groupingSlot(ctx: CommandContext): Grouping {
  const ungroup = standing("selection.ungroup", ctx);
  const group = standing("selection.group", ctx);
  if (ungroup === "runs") return "ungroup";
  if (group === "runs") return "group";
  return ungroup ? "ungroup" : group ? "group" : "paste";
}
const GROUPING: Record<Grouping, { command: string; icon: Icon }> = {
  ungroup: { command: "selection.ungroup", icon: ICONS.ungroup },
  group: { command: "selection.group", icon: ICONS.group },
  paste: { command: "drawing.paste", icon: ICONS.paste },
};
const short = () => messages(radialMessages).short;

/** "Arrange" of a node's More: its group, inside its frame, when it stands in one; else the whole canvas. Its arc of layouts arranges the same. */
function arrangeAround(nodeOf: (ctx: CommandContext) => string | null | undefined, key: string): RingSlot {
  const groupOfNode = (ctx: CommandContext) => {
    const id = nodeOf(ctx);
    return id ? groupHolding(id) : null;
  };
  return {
    key,
    command: (ctx) => (groupOfNode(ctx) ? "group.arrange" : "scene.arrange"),
    short: "arrange",
    icon: ICONS.arrange,
    // The canvas, whole: not whatever Excalidraw has selected elsewhere.
    context: (ctx) => {
      const groupId = groupOfNode(ctx);
      return groupId ? { ...ctx, groupId } : { ...ctx, selectionIds: [] };
    },
    arc: arrangePetals((ctx) => {
      const groupId = groupOfNode(ctx);
      return groupId ? { kind: "group", id: groupId } : { kind: "scene", only: [] };
    }),
  };
}
const folded = (ctx: CommandContext) => canvasStore.getState().frames.find((f) => f.id === ctx.groupId)?.group?.folded === true;
/**
 * Arrange moves nodes and frames, and drawings stay where they are: for a selection of drawings
 * alone there is nothing for the selection's Arrange to move, so it is greyed with its reason.
 */
function drawingsAlone(ctx: CommandContext): string | null {
  const ids = new Set(ctx.selectionIds ?? []);
  const selected = canvasStore.getState().api?.getSceneElements().filter((e) => ids.has(e.id)) ?? [];
  const alone = selected.length > 0 && selected.every((e) => e.type !== "frame" && nodeKindOf(e) === null && !e.frameId);
  return alone ? messages(radialMessages).drawingsStay : null;
}

/**
 * The five rings, positions clockwise from the top. A
 * ring holds only real buttons: they are spread evenly around it, so a ring
 * of fewer than eight leaves no empty place. Each but the canvas's ends with More (↖ on a ring
 * of eight), which opens its arc: what the ring has no room for, clockwise, its places fixed and greyed when
 * they cannot run (Excalidraw's own full menu the selection's last: nothing of it is lost). The canvas's has
 * Kanban there. Every Arrange opens an arc of the layouts (a terminal's and a Fleet's, More's Arrange, in the
 * place of More's arc), and the canvas's Other agent an arc of the agents found on this machine (./petals.ts).
 */
export const RINGS: Record<RingKind, readonly RingSlot[]> = {
  canvas: [
    {
      key: "launch.default",
      command: defaultLaunch,
      short: () => agentNameOf(defaultLaunch()),
      // Never shown: the agent's own mark always stands in its place (`iconOf`). Resume's Play is for resuming.
      icon: ICONS.console,
      iconOf: () => AGENTS[defaultAgent(agentsStore.getState().agents)].Icon,
    },
    { key: "launch.second", command: secondLaunch, short: () => agentNameOf(secondLaunch()), icon: ICONS.console, iconOf: () => agentIconOf(secondLaunch()) },
    { command: "agent.inFolder", short: "inFolder", icon: ICONS.inFolder },
    // A choice of Generic or the repo's fleet types: a level; with no type, Generic starts at once.
    { command: "agent.fleet", short: "fleet", icon: ICONS.fleet, arc: fleetPetals, look: lookForFleetTypes, waiting: fleetTypesPending },
    { command: "drawing.paste", short: "paste", icon: ICONS.paste },
    // Its layouts arrange what the palette's Choose a layout would: the selection when it holds several elements, else the canvas.
    { command: "scene.arrange", short: "arrange", icon: ICONS.arrange, arc: arrangePetals((ctx) => ({ kind: "scene", only: selectionOf(ctx) })) },
    { command: "agent.other", short: "otherAgent", icon: ICONS.otherAgent, arc: agentPetals, look: lookForAgents, waiting: waitingForAgents },
    // A board in More's place (12 Nov): the canvas ring has no More. Overview, export, import and PNG are the palette's.
    { command: "studio.kanban", short: "kanban", icon: ICONS.kanban },
  ],
  terminal: [
    // Review leads: the one place to read what the agent changed. Copy is in More, first there (greyed with nothing selected).
    { command: "terminal.review", short: "review", icon: ICONS.review },
    { command: "terminal.paste", short: "paste", icon: ICONS.paste },
    { command: "terminal.rename", short: "rename", icon: ICONS.rename },
    // A chat's restart is a command of its own (its process is the engine's), as in its ⋯ menu. A saved ring knows the place by the terminal's.
    { key: "terminal.relaunch", command: (ctx) => (isChat(ctx) ? "chat.restart" : "terminal.relaunch"), short: "restart", icon: ICONS.restart },
    { command: "terminal.close", short: "close", icon: ICONS.close, danger: true },
    // Duplicate is in More, "⋯", the palette and Ctrl+D: its place is the quick note's (src/nodes/note).
    { command: "terminal.note", short: "note", icon: ICONS.note },
    {
      key: "terminal.pauseResume",
      command: (ctx) => (resumes(ctx) ? "terminal.resume" : "terminal.pause"),
      short: (ctx) => (resumes(ctx) ? short().resume : short().pause),
      icon: ICONS.pause,
      iconOf: (ctx) => (resumes(ctx) ? ICONS.resume : ICONS.pause),
    },
    moreOf([
      { command: "terminal.copy", short: "copy", icon: ICONS.copy },
      { command: "terminal.stop", short: "stop", icon: ICONS.stop },
      { command: "terminal.duplicate", short: "duplicate", icon: ICONS.duplicate },
      { command: "terminal.leaveGroup", short: "leaveGroup", icon: ICONS.leaveGroup },
      arrangeAround((ctx) => ctx.terminalId, "terminal.arrange"),
      // Last: the others keep the places they are known by.
      { command: "terminal.addToChat", short: "toChat", icon: ICONS.toChat },
    ]),
  ],
  group: [
    { command: "group.addAgent", short: "addAgent", icon: ICONS.addAgent, arc: groupAgentPetals, look: lookForAgents, waiting: waitingForAgents },
    { command: "group.rename", short: "rename", icon: ICONS.rename },
    { command: "group.linkFleet", short: "linkFleet", icon: ICONS.linkFleet, arc: linkFleetPetals, look: lookForFleetTypes, waiting: fleetTypesPending },
    { command: "group.pause", short: "pause", icon: ICONS.pause },
    { command: "group.close", short: "close", icon: ICONS.close, danger: true },
    { command: "group.arrange", short: "arrange", icon: ICONS.arrange, arc: arrangePetals((ctx) => (ctx.groupId ? { kind: "group", id: ctx.groupId } : null)) },
    { command: "group.resume", short: "resume", icon: ICONS.resume },
    moreOf([
      { command: "group.ungroup", short: "ungroup", icon: ICONS.ungroup },
      {
        command: "group.fold",
        short: (ctx) => (folded(ctx) ? short().unfold : short().fold),
        icon: ICONS.fold,
        iconOf: (ctx) => (folded(ctx) ? ICONS.unfold : ICONS.fold),
      },
      { command: "group.frame", short: "zoom", icon: ICONS.zoom },
    ]),
  ],
  fleet: [
    { command: "fleet.write", short: "write", icon: ICONS.write },
    { command: "fleet.rename", short: "rename", icon: ICONS.rename },
    { command: "fleet.remove", short: "close", icon: ICONS.close, danger: true },
    { command: "fleet.link", short: "link", icon: ICONS.link },
    { command: "fleet.paste", short: "paste", icon: ICONS.paste },
    { command: "fleet.note", short: "note", icon: ICONS.note },
    moreOf([arrangeAround((ctx) => ctx.fleetId, "fleet.arrange"), { command: "fleet.leaveGroup", short: "leaveGroup", icon: ICONS.leaveGroup }]),
  ],
  selection: [
    { command: "drawing.copy", short: "copy", icon: ICONS.copy },
    {
      key: "selection.grouping",
      command: (ctx) => GROUPING[groupingSlot(ctx)].command,
      short: (ctx) => short()[groupingSlot(ctx)],
      icon: ICONS.paste,
      iconOf: (ctx) => GROUPING[groupingSlot(ctx)].icon,
    },
    { command: "drawing.duplicate", short: "duplicate", icon: ICONS.duplicate },
    { command: "drawing.front", short: "toFront", icon: ICONS.front },
    { command: "drawing.delete", short: "delete", icon: ICONS.delete, danger: true },
    { command: "drawing.back", short: "toBack", icon: ICONS.back },
    // Its layouts arrange the selection's blocks, or inside the one group selected: the ring's selection, never the whole canvas.
    {
      command: "scene.arrangeSelection",
      short: "arrange",
      icon: ICONS.arrange,
      reason: drawingsAlone,
      arc: arrangePetals((ctx) => ({ kind: "selection", only: selectionOf(ctx) })),
    },
    moreOf([
      { command: "drawing.lock", short: () => (selectionLocked() ? short().unlock : short().lock), icon: ICONS.lock, iconOf: () => (selectionLocked() ? ICONS.unlock : ICONS.lock) },
      { command: "drawing.more", short: "options", icon: ICONS.options },
    ]),
  ],
};

/** The place of the More wedge in a ring: the last; -1, never a wedge, for a ring without one (the canvas's). */
export const moreSlotOf = (kind: RingKind): number => RINGS[kind].findIndex((slot) => slot.command === null);
/** Whether a ring ends with More. */
export const hasMore = (kind: RingKind): boolean => moreSlotOf(kind) >= 0;
/** The wedges a ring shows: its commands, More included. */
export const wedgeCountOf = (kind: RingKind): number => RINGS[kind].length;

export interface RingLine {
  /** Null for More, which opens its arc rather than running a command. */
  command: Command | null;
  /** The context it runs in: the ring's, or its slot's own. */
  context: CommandContext;
  /** The More wedge. */
  more: boolean;
  /**
   * It opens a level rather than running its command: More, Arrange, Other agent. Not when its level would hold exactly
   * one entry (the one-entry rule): its chip runs that entry, or is greyed with that entry's reason.
   */
  opens: boolean;
  /** Marked among the wedges of its arc: the saved layout, the default agent. */
  marked: boolean;
  /** A word under its name in the hub that is no reason (it still runs). */
  note: string | null;
  /** The full name: the hub's, and the button's for assistive technology. */
  label: string;
  /** The name under the icon, in the wedge. */
  short: string;
  Icon: Icon;
  enabled: boolean;
  /** Why it is greyed, when the command says. */
  reason: string | null;
  danger: boolean;
}

/** The command a slot runs now: its own, or the registry's of its id. */
function commandOf(slot: RingSlot, ring: CommandContext, commands: readonly Command[]): Command | undefined {
  const { command } = slot;
  if (command !== null && typeof command === "object") return command;
  const id = typeof command === "function" ? command(ring) : command;
  return commands.find((c) => c.id === id);
}

/** A button as it shows now: its command, name, icon, and whether it can run. */
export function lineOf(slot: RingSlot, ring: CommandContext, commands: readonly Command[] = COMMANDS): RingLine | null {
  if (slot.command === null) return moreLine(ring, slot);
  const command = commandOf(slot, ring, commands);
  if (!command) return null;
  const ctx = slot.context?.(ring) ?? ring;
  const available = command.available(ctx);
  // Greyed, it always says why: its command's own reason, else the ring's, else (not available in this context) the command's
  // "why not here", else the generic words. A chip is never greyed in silence: the hub tells, pointed at or reached by the arrows.
  const own = available ? (command.disabled?.(ctx) ?? slot.reason?.(ctx) ?? null) : (command.unavailable?.(ctx) ?? catalog().reasons.notHere);
  // One entry is no choice: a chip that would open a level of one is that entry, greyed as it is.
  const only = available && own === null ? soleEntry(slot, ctx) : null;
  const onlyLine = only ? lineOf(only.slot, only.context, commands) : null;
  const reason = own ?? (onlyLine && !onlyLine.enabled ? onlyLine.reason : null);
  return {
    command,
    context: ctx,
    more: false,
    label: labelOf(command, ctx),
    short: typeof slot.short === "function" ? slot.short(ring) : short()[slot.short],
    Icon: slot.iconOf?.(ring) ?? slot.icon,
    enabled: available && reason === null && !(onlyLine && !onlyLine.enabled),
    reason,
    danger: slot.danger ?? false,
    opens: onlyLine ? onlyLine.opens : slot.arc !== undefined,
    marked: slot.marked?.(ctx) ?? false,
    note: slot.note?.(ctx) ?? null,
  };
}

/** The More wedge: there while it holds something; it opens its level (its one entry, when it holds just one). */
export function moreLine(ring: CommandContext, slot?: RingSlot): RingLine {
  const text = messages(radialMessages);
  const only = slot ? soleEntry(slot, ring) : null;
  const onlyLine = only ? lineOf(only.slot, only.context) : null;
  return {
    command: null,
    context: ring,
    more: true,
    opens: onlyLine ? onlyLine.opens : true,
    marked: false,
    note: null,
    label: text.more,
    short: text.short.more,
    Icon: ICONS.more,
    // A More that holds one entry is that entry: greyed as it is, with its reason.
    enabled: !onlyLine || onlyLine.enabled,
    reason: onlyLine && !onlyLine.enabled ? onlyLine.reason : null,
    danger: false,
  };
}

/** A ring's wedges as they show now, clockwise from the top: its commands, then More when it has one. */
export function ringLines(kind: RingKind, ctx: CommandContext): (RingLine | null)[] {
  return RINGS[kind].map((slot) => lineOf(slot, ctx));
}

/**
 * The one entry the level of `slot` would hold (every entry counted, greyed ones too), when it holds exactly one; null
 * when it holds more or none, has none, or waits on its first look (what it lists is not final yet). The one-entry rule.
 */
export function soleEntry(slot: RingSlot, ctx: CommandContext): { slot: RingSlot; context: CommandContext } | null {
  if (!slot.arc || slot.waiting?.()) return null;
  const entries = slot.arc(ctx);
  return entries.length === 1 ? { slot: entries[0]!, context: ctx } : null;
}

/** The arc `slot` would open now: its wedges, the context they run in (the slot's own) and its name; null when it has none or is greyed. */
export function arcOf(slot: RingSlot, ring: CommandContext): { slots: readonly RingSlot[]; context: CommandContext; label: string } | null {
  if (!slot.arc) return null;
  const line = lineOf(slot, ring);
  if (!line?.enabled) return null;
  return { slots: slot.arc(line.context), context: line.context, label: line.label };
}
