import type { CSSProperties } from "react";
import { screenRectOf } from "@/agents/placement";
import { ROLES } from "@/agents/roles";
import { useCanvas } from "../canvasStore";
import { isGroup } from "../groups";
import { scrollLayerPlace, ScrollLayer } from "./layers";

/**
 * Frame outlines, painted under the transparent canvas:
 * tinted with the role's color for groups, sober grey for plain frames.
 * Placed at the view's zoom in a layer that scrolls: a pan moves that layer and
 * draws no outline again; a zoom, which resizes them, does.
 *
 * A group that holds nodes is marked `data-frost`, in every palette: the one rule of index.css that frosts it (what
 * lies behind blurred under a light tint of the canvas) is the glass chrome's, every palette's, so the frost is laid by
 * that rule's selector alone. Its tint then stands in for the role's (a class, which that rule outweighs). The outline
 * is a sibling under the canvas and the nodes, never their ancestor, so their own panes still blur. A group of groups
 * is never frosted: its groups' frost stands on the picture, and no two frosts stack.
 */
export function GroupBackdrops() {
  const frames = useCanvas((s) => s.frames);
  const zoom = useCanvas((s) => s.view.zoom);
  const place = scrollLayerPlace(zoom);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <ScrollLayer>
        {frames.map((frame) => {
          // A folded group is only its label.
          if (frame.group?.folded) return null;
          const rect = screenRectOf(frame, place);
          const color = frame.group ? ROLES[frame.group.role].color : null;
          return (
            <div
              key={frame.id}
              data-backdrop
              data-frost={isGroup(frame) && !frame.nest ? "" : undefined}
              className="absolute border bg-(--dp-role-tint)"
              style={
                {
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  borderRadius: 12 * zoom,
                  borderColor: color
                    ? `color-mix(in srgb, ${color} 60%, transparent)`
                    : "color-mix(in srgb, var(--dp-text-2) 45%, transparent)",
                  "--dp-role-tint": color ? `color-mix(in srgb, ${color} 4%, transparent)` : undefined,
                } as CSSProperties
              }
            />
          );
        })}
      </ScrollLayer>
    </div>
  );
}
