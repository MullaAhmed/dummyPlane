import { useMemo } from "react";
import { DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useCanvas } from "@/canvas/canvasStore";
import type { CommandContext } from "@/commands/command";
import { COMMANDS } from "@/commands/registry";
import { CommandItem } from "@/menus/CommandItem";
import { useNodes } from "@/store/nodes";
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
  // Read again while the menu is open: the mission moves on, a Fleet is dragged into a group.
  useNodes((s) => s.nodes);
  useCanvas((s) => s.frames);
  const has = (...ids: string[]) => ids.some((id) => COMMANDS.find((c) => c.id === id)?.available(ctx));
  return (
    <HeaderMenu label={label}>
      <CommandItem id="fleet.overnight" ctx={ctx} />
      <CommandItem id="fleet.board" ctx={ctx} />
      <CommandItem id="fleet.manager" ctx={ctx} />
      <CommandItem id="fleet.stop" ctx={ctx} />
      <CommandItem id="fleet.loops" ctx={ctx} />
      <DropdownMenuSeparator />
      {/* The name field takes the keyboard: the closing menu must not hand it back to "⋯", and the field waits until the menu's
          focus trap has let go, or it would lose the focus at once and end the rename (as ProjectCard's). */}
      <CommandItem
        id="fleet.rename"
        ctx={ctx}
        before={keepFocusAfterMenu}
        run={() => {
          requestAnimationFrame(onRename);
        }}
      />
      <CommandItem id="fleet.note" ctx={ctx} before={keepFocusAfterMenu} />
      {/* Its dummyplane:// address, which an agent reads with read_node. */}
      <CommandItem id="fleet.copyLink" ctx={ctx} />
      <DropdownMenuSeparator />
      <CommandItem id="fleet.pauseAll" ctx={ctx} />
      <CommandItem id="fleet.resumeAll" ctx={ctx} />
      <CommandItem id="fleet.remoteControl" ctx={ctx} />
      {has("fleet.cleanUp", "fleet.leaveGroup") && <DropdownMenuSeparator />}
      <CommandItem id="fleet.cleanUp" ctx={ctx} />
      <CommandItem id="fleet.leaveGroup" ctx={ctx} />
    </HeaderMenu>
  );
}
