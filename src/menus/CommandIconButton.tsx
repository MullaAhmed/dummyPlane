import type { ComponentProps } from "react";
import { useCanvas } from "@/canvas/canvasStore";
import { labelOf, runCommand, type CommandContext } from "@/commands/command";
import { ICONS } from "@/commands/icons";
import { COMMANDS } from "@/commands/registry";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { useNodes } from "@/store/nodes";

/**
 * A panel's icon button drawn from a command of the registry, as CommandItem draws a ⋯ row: its name and its glyph are
 * the command's own, so the ring, the menus, the palette and a panel say one thing and cannot drift apart. In danger
 * ink when the command ends something. Pressing it runs the command, a failure said as the palette says it.
 */
export function CommandIconButton({
  id,
  ctx,
  className,
  ...props
}: { id: string; ctx: CommandContext } & Omit<ComponentProps<typeof IconButton>, "label" | "onClick" | "children">) {
  // Read again when the scene or a node's payload changes: a terminal moved into a group.
  useCanvas((s) => s.frames);
  useNodes((s) => s.nodes);
  const command = COMMANDS.find((c) => c.id === id);
  if (!command || !command.available(ctx)) return null;
  const glyph = command.iconOf?.(ctx) ?? command.icon;
  const Icon = glyph ? ICONS[glyph] : null;
  return (
    <IconButton
      {...props}
      label={labelOf(command, ctx)}
      onClick={() => runCommand(command, ctx)}
      className={cn(command.tone === "danger" && "hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger", className)}
    >
      {Icon && <Icon className="size-3.5" />}
    </IconButton>
  );
}
