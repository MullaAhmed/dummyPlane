import { Fragment, type ReactNode } from "react";
import { DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useCanvas } from "@/canvas/canvasStore";
import type { CommandContext } from "@/commands/command";
import { COMMANDS } from "@/commands/registry";
import { useNodes } from "@/store/nodes";
import type { ResolvedList } from "./menuLayout";

/** Whether the command of this key applies in `ctx`: a row that does not is not drawn, nor a separator with nothing after it. */
export function commandVisible(key: string, ctx: CommandContext): boolean {
  return COMMANDS.find((c) => c.id === key)?.available(ctx) ?? false;
}

/**
 * The rows of a ⋯ menu in the order the person arranged: the pinned ones first, a separator, then each section, a
 * separator between two sections that both show something. `render` draws one key; `visible` says whether it shows now.
 */
export function MenuRows({ entries, render, visible }: { entries: ResolvedList; render: (key: string) => ReactNode; visible: (key: string) => boolean }) {
  // Read again when the scene or a node's payload changes while the menu is open (a row's availability).
  useCanvas((s) => s.frames);
  useNodes((s) => s.nodes);
  const pinned = entries.pinned.filter(visible);
  const sections = entries.sections.map((section) => ({ id: section.id, keys: section.keys.filter(visible) })).filter((section) => section.keys.length > 0);
  return (
    <>
      {pinned.map((key) => (
        <Fragment key={`pinned-${key}`}>{render(key)}</Fragment>
      ))}
      {pinned.length > 0 && sections.length > 0 && <DropdownMenuSeparator />}
      {sections.map((section, i) => (
        <Fragment key={section.id}>
          {i > 0 && <DropdownMenuSeparator />}
          {section.keys.map((key) => (
            <Fragment key={key}>{render(key)}</Fragment>
          ))}
        </Fragment>
      ))}
    </>
  );
}
