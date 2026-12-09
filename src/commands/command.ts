import { toastError } from "@/lib/errorToast";
import { messages } from "@/i18n";
import type { Point } from "@/agents/terminals";
import type { IconName } from "./icons";
import { commandsMessages } from "./messages";
import type { Shortcut } from "./shortcuts";

/** What a command knows of the moment it runs in. */
export interface CommandContext {
  /** A project is open, its workspace on screen. */
  project: boolean;
  workspaceId: string | null;
  /** Terminals of the workspace on screen. */
  terminalCount: number;
  /** The terminal that has the keyboard, else the last of the workspace to have had it. */
  terminalId: string | null;
  /** Where the radial menu was opened, in scene coordinates: what it creates goes there. */
  at?: Point;
  /** The group the radial menu points at; else the current terminal's. */
  groupId?: string | null;
  /** The fleet the radial menu points at. */
  fleetId?: string | null;
  /**
   * The elements the radial menu's selection ring points at. Excalidraw commits the
   * selection the press just made a render later: a command reads these, not its state.
   */
  selectionIds?: readonly string[];
}

/**
 * What ran a command: the radial ring, pressed with the pointer, gives its context the press point (`at`); a
 * shortcut and the palette, a keyboard surface, give none. The motion a command sets off follows it.
 */
export function inputOf(ctx: CommandContext): "keyboard" | "pointer" {
  return ctx.at === undefined ? "keyboard" : "pointer";
}

/**
 * One function of the application. Its shortcut, its palette line (J8) and
 * its radial menu entry run this same command: they never diverge.
 */
export interface Command {
  id: string;
  /** Fixed, or read when the palette lists it ("Maximize" / "Restore"). */
  label: string | ((ctx: CommandContext) => string);
  /** Fixed, or named after the moment ("Terminal · Batman"). */
  section: string | ((ctx: CommandContext) => string);
  keywords: readonly string[];
  shortcut?: Shortcut;
  /** A key shown at the right for display only: Excalidraw's one-letter tools. */
  keys?: string;
  available: (ctx: CommandContext) => boolean;
  /** Its glyph, a meaning of the icon map (./icons.ts): the one a menu row shows, as the ring does. */
  icon?: IconName;
  /** The glyph of the moment ("Pause" / "Resume"), when it changes with the context. */
  iconOf?: (ctx: CommandContext) => IconName;
  /** Ends something: its row in danger ink, last in its section. */
  tone?: "danger";
  /** A switch: its menu row is a checked one, read in this context; running it turns it the other way. */
  checked?: (ctx: CommandContext) => boolean;
  /** Listd but greyed, with why: an agent not found on this computer, as in the Agent menu. */
  disabled?: (ctx: CommandContext) => string | null;
  /**
   * Why it is not available in this context, in a few words, for a surface that keeps its place and greys it (a ring's chip: its
   * hub says why, the keyboard's arrows reach it too); one that leaves it out (a ⋯ menu, the palette) never asks. Without it a
   * greyed chip says the generic "not available here".
   */
  unavailable?: (ctx: CommandContext) => string;
  run: (ctx: CommandContext) => void | Promise<void>;
}

export function labelOf(command: Command, ctx: CommandContext): string {
  return typeof command.label === "function" ? command.label(ctx) : command.label;
}

export function sectionOf(command: Command, ctx: CommandContext): string {
  return typeof command.section === "function" ? command.section(ctx) : command.section;
}

/**
 * The available command of a shortcut, if any. A greyed one does not take its key: it goes on
 * where it was going (Excalidraw's own Ctrl+Shift+G, for a selection Ungroup cannot take).
 */
export function commandFor(commands: readonly Command[], shortcut: Shortcut, ctx: CommandContext): Command | null {
  return commands.find((command) => command.shortcut === shortcut && command.available(ctx) && !command.disabled?.(ctx)) ?? null;
}

/** Runs a command; a failure says so, like the menus. */
export function runCommand(command: Command, ctx: CommandContext) {
  const fail = (error: unknown) => {
    const text = messages(commandsMessages);
    const like = text.failedLike[command.id];
    toastError(like ?? text.failed(labelOf(command, ctx)), { error });
  };
  try {
    void Promise.resolve(command.run(ctx)).catch(fail);
  } catch (error) {
    fail(error);
  }
}
