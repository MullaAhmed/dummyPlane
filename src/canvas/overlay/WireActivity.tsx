import type { ReactNode } from "react";
import { useCanvas, useCanvasPlace } from "../canvasStore";
import { useWireActivity } from "../wireActivity";
import { activeWires, pathData, wiresOf } from "./wirePaths";

/**
 * What shows over the wires, which are faint at rest (`wireColor`, @/agents/wires): the lines of the node the user is
 * at, and the messages passing.
 *
 * The picked node is the one whose terminal they type in, else the one selected. Its lines are drawn in the accent over
 * the faint ones: solid to who opened it and to what it is linked to, dashed to the agents it talked to, dotted to its
 * Decider, the talk lines a family's group does not draw at rest among them. Drawn here, never written to the scene:
 * picking a node is no change to the drawing.
 *
 * A message passing over a wire: a light runs along it, from the fleet
 * to the agent or back, then fades (index.css, `.dp-wire-pulse`). The wires
 * are one of the screen's moments, so colour and motion live here, but no
 * glow or blur. Nothing is mounted while the wires are quiet and no node is
 * picked, so no animation runs then. With reduced motion the light does not
 * run: the wire is lit for the message's length and fades, its opacity alone.
 * On a wire that is not drawn, its line shows under the light and goes with it.
 */
export function WireActivity() {
  const picked = useCanvas((s) => s.activeNode ?? (s.view.selectedIds.length === 1 ? s.view.selectedIds[0] : null));
  const quiet = useWireActivity((s) => Object.keys(s.pulses).length === 0);
  return quiet && picked === null ? null : <LitWires picked={picked} />;
}

function LitWires({ picked }: { picked: string | null }) {
  const pulses = useWireActivity((s) => s.pulses);
  const wires = useCanvas((s) => s.wires);
  const frames = useCanvas((s) => s.frames);
  const lit = wiresOf(wires, picked);
  const active = activeWires(wires, frames, pulses);
  if (active.length === 0 && lit.length === 0) return null;
  return (
    <svg
      aria-hidden
      data-wire-activity
      className="pointer-events-none absolute inset-0 size-full overflow-hidden"
      // Over Excalidraw's scene canvas (z-index 1, earlier in the page), under its interactive canvas and the terminals (2):
      // the light runs on the wire, never over a node.
      style={{ zIndex: 1 }}
    >
      <SceneGroup>
        {lit.map((wire) => (
          <path key={wire.id} d={pathData(wire.points, "toAgent")} data-lit-wire={wire.id} data-stroke={wire.stroke ?? "solid"} className="dp-wire-lit" />
        ))}
        {active.map(({ wire, direction, at }) => {
          const d = pathData(wire.points, direction);
          return (
            // Keyed by its time: a newer message starts the animation again.
            <g key={`${wire.id}:${at}`} data-wire={wire.id} data-direction={direction} className="dp-wire-pulse">
              {wire.hidden && <path d={d} data-stroke={wire.stroke ?? "solid"} className="dp-wire-trail" />}
              {/* Hidden unless motion is reduced: then the wire is lit and fades, and no light runs. */}
              <path d={d} className="dp-wire-glow" />
              <path d={d} className="dp-wire-packet" pathLength={1} />
              <path d={d} className="dp-wire-packet dp-wire-packet--late" pathLength={1} />
            </g>
          );
        })}
      </SceneGroup>
    </svg>
  );
}

/**
 * Scene coordinates, drawn at the view's scale like the wire under it. The lights
 * come in as `children`: a pan or a zoom draws this group again, not the paths.
 */
function SceneGroup({ children }: { children: ReactNode }) {
  const { scrollX, scrollY, zoom } = useCanvasPlace();
  return <g transform={`scale(${zoom}) translate(${scrollX} ${scrollY})`}>{children}</g>;
}
