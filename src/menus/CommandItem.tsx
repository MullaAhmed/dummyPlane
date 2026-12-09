import { DropdownMenuItem, DropdownMenuShortcut } from "@/components/ui/dropdown-menu";
import { useCanvas } from "@/canvas/canvasStore";
import { labelOf, runCommand, type CommandContext } from "@/commands/command";
import { ICONS } from "@/commands/icons";
import { COMMANDS } from "@/commands/registry";
import { GreyedHint } from "@/shell/GreyedHint";
import { useNodes } from "@/store/nodes";

/**
 * A row of a ⋯ menu drawn from a command of the registry, so the menu, the palette and the ring say one thing: its
 * glyph (the one the ring shows), its full name, its registered key at the right, in danger ink when it ends
 * something. A command that cannot run in this context is not drawn; one that could run but not now is greyed by its
 * ink, with its reason in the app's hint. Choosing it runs the command, a failure said as the palette says it.
 *
 * `run` is the menu's own way of running it (a Duplicate offered only where there is somewhere to duplicate into),
 * `before` what the menu does first (keeping the keyboard where it was for a note that takes it).
 */
export function CommandItem({ id, ctx, run, before }: { id: string; ctx: CommandContext; run?: () => void; before?: () => void }) {
  // Read again when the scene or a node's payload changes while the menu is open: a terminal dragged into a group.
  useCanvas((s) => s.frames);
  useNodes((s) => s.nodes);
  const command = COMMANDS.find((c) => c.id === id);
  if (!command || !command.available(ctx)) return null;
  const reason = command.disabled?.(ctx) ?? null;
  const glyph = command.iconOf?.(ctx) ?? command.icon;
  const Icon = glyph ? ICONS[glyph] : null;
  return (
    <GreyedHint label={reason} side="right">
      <DropdownMenuItem
        data-command={id}
        variant={command.tone === "danger" ? "destructive" : "default"}
        disabled={reason !== null}
        // Greyed by its ink, never by opacity (the design system's Disabled): a row that says why reads at 4.5:1.
        className={reason !== null ? "text-dp-text-3 data-disabled:opacity-100" : undefined}
        onSelect={() => {
          before?.();
          if (run) run();
          else runCommand(command, ctx);
        }}
      >
        {Icon && <Icon />}
        <span className="min-w-0 flex-1 truncate">{labelOf(command, ctx)}</span>
        {command.shortcut && <DropdownMenuShortcut>{command.shortcut}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    </GreyedHint>
  );
}
