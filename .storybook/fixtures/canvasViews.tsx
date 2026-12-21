/*
 * The boxes the canvas area's stories stand in: the Fleet node's lower half, and the mission read from the canvas as
 * the panel reads it.
 */
import type { ReactNode } from "react";
import type { Mission } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import { useNodes } from "@/store/nodes";
import { FLEET_ID } from "./canvas";

/** The mission the Fleet node on the canvas holds (`seedFleet`), followed as it changes. */
export function OfFleet({ id = FLEET_ID, children }: { id?: string; children: (mission: Mission) => ReactNode }) {
  const mission = useNodes((s) => missionOf(s.nodes[id]));
  return mission ? children(mission) : null;
}

/** A card on the Fleet node's own surface (FleetNode: the head's), around one of the mission panel's parts. */
export function InNode({ children, width = 440 }: { children: ReactNode; width?: number }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dp-line bg-dp-terminal-head p-3 text-xs text-dp-text-2" style={{ width }}>
      {children}
    </div>
  );
}

/** The edit panel's glass card, around one of its parts. */
export function InPanel({ children, width = 336 }: { children: ReactNode; width?: number }) {
  return (
    <div className="dp-glass-strong flex flex-col gap-2 rounded-xl p-4" style={{ width }}>
      {children}
    </div>
  );
}
