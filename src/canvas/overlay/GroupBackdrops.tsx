import { memo, type CSSProperties } from "react";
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
 *
 * The blur and the tint are a pane inside the outline (`FrostPane`), cut to the part of the group in sight: a group is
 * often larger than the window, and its blurred layer was all of it, the largest the window held (163 MB of graphics
 * memory for one group, measured). Beyond the window the frost is never seen.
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
            >
              {isGroup(frame) && !frame.nest && <FrostPane x={rect.x} y={rect.y} width={rect.width} height={rect.height} />}
            </div>
          );
        })}
      </ScrollLayer>
    </div>
  );
}

/**
 * The part of the window that frost is laid on, in the scroll layer's pixels, as a key: the window grown by a step of
 * the grid on each side (wider than the largest blur spreads: the Frost slider at 40 px gives the group a blur of 20, felt some 60 px away), its edges on that grid. A pan changes
 * it only when the window crosses a line of the grid: a pane moved and resized then costs little, since no blur is
 * drawn while the canvas moves (canvasMoving.ts).
 */
const COVER_STEP = 96;

function coverKey(s: { view: { scrollX: number; scrollY: number; zoom: number; width: number; height: number } }): string {
  const { scrollX, scrollY, zoom, width, height } = s.view;
  const step = COVER_STEP;
  const left = -scrollX * zoom;
  const top = -scrollY * zoom;
  return [Math.floor(left / step) - 1, Math.floor(top / step) - 1, Math.ceil((left + width) / step) + 1, Math.ceil((top + height) / step) + 1, step].join(",");
}

/** The group's frost (index.css, [data-frost-pane]): what of its outline's inside is in sight, or nothing. */
const FrostPane = memo(function FrostPane({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const [c0, r0, c1, r1, step] = useCanvas(coverKey).split(",").map(Number);
  // Inside the outline's 1 px border, which clips the pane to its rounded corners (its `contain: strict`).
  const left = Math.max(x + 1, c0 * step);
  const top = Math.max(y + 1, r0 * step);
  const right = Math.min(x + width - 1, c1 * step);
  const bottom = Math.min(y + height - 1, r1 * step);
  if (right <= left || bottom <= top) return null;
  return <div data-frost-pane="" className="absolute" style={{ left: left - x - 1, top: top - y - 1, width: right - left, height: bottom - top }} />;
});
