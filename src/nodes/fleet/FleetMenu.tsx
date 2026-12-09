import { useMemo, type ReactNode } from "react";
import type { CommandContext } from "@/commands/command";
import { CommandItem } from "@/menus/CommandItem";
import { commandVisible, MenuRows } from "@/menus/MenuRows";
import { useMenuEntries } from "@/menus/useMenuEntries";
import { HeaderMenu, keepFocusAfterMenu } from "../terminal/NodeHeader";

/**
 * The Fleet's "⋯": the mission's own actions first (Overnight run…, Board, Manager, Stop the mission, Loops…, D-15),
 * then the chores (Rename, Quick note, Copy link), its agents (Pause all, Resume all, Remote Control), and last what it
 * needs now and then (Clean up leftovers…, Leave the group). Every row is a command of the registry
 * (src/commands/catalog/fleet.ts) for this Fleet; a row that does not apply is not drawn, nor a separator with nothing
 * after it.
 */
export function FleetMenu({ nodeId, label, workspaceId, onRename }: { nodeId: string; label: string; workspaceId: string | null; onRename: () => void }) {
  const ctx = useMemo<CommandContext>(() => ({ project: true, workspaceId, terminalCount: 0, terminalId: null, fleetId: nodeId }), [nodeId, workspaceId]);
  const entries = useMenuEntries("menu.fleet");
  const render = (key: string): ReactNode => {
    switch (key) {
      // The name field takes the keyboard: the closing menu must not hand it back to "⋯", and the field waits until the menu's
      // focus trap has let go, or it would lose the focus at once and end the rename (as ProjectCard's).
      case "fleet.rename":
        return <CommandItem id={key} ctx={ctx} before={keepFocusAfterMenu} run={() => requestAnimationFrame(onRename)} />;
      case "fleet.note":
        return <CommandItem id={key} ctx={ctx} before={keepFocusAfterMenu} />;
      default:
        return <CommandItem id={key} ctx={ctx} />;
    }
  };
  return (
    <HeaderMenu label={label}>
      <MenuRows entries={entries} render={render} visible={(key) => commandVisible(key, ctx)} />
    </HeaderMenu>
  );
}
