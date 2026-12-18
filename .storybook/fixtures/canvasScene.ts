/*
 * What the canvas overlays draw from: the view, frames of groups, node rects, wires and strips, without a scene.
 */
import type { SceneFrame } from "@/canvas/groups";
import { canvasStore } from "@/canvas/canvasStore";
import type { WirePath } from "@/canvas/overlay/wirePaths";

export function seedView(patch: Record<string, unknown> = {}) {
  canvasStore.setState((s) => ({ view: { ...s.view, scrollX: 0, scrollY: 0, zoom: 1, tool: "selection", ...patch } }));
}

export const frame = (id: string, name: string, x: number, y: number, width: number, height: number, memberIds: string[], patch: Partial<SceneFrame> = {}): SceneFrame => ({
  id,
  name,
  x,
  y,
  width,
  height,
  memberIds,
  group: { role: "backend", pantheon: "marvel" },
  ...patch,
});

export const EXAMPLE_FRAMES: SceneFrame[] = [
  frame("g-signin", "Sign-in rework", 60, 80, 420, 220, ["t-hulk", "t-thor"]),
  frame("g-docs", "Index the repo", 540, 80, 380, 220, ["t-loki", "t-sif"], { group: { role: "docs", pantheon: "marvel", speciality: "Read the whole repo" } }),
];

export function seedFrames(frames: SceneFrame[] = EXAMPLE_FRAMES) {
  canvasStore.setState({ frames });
}

export const wire = (id: string, fleetId: string, targetId: string, points: [number, number][], patch: Partial<WirePath> = {}): WirePath => ({
  id,
  fleetId,
  targetId,
  points: points.map(([x, y]) => ({ x, y })),
  ...patch,
});
