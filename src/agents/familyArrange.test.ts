import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf } from "@/canvas/groups";
import { foldedIn, isFoldedIn } from "@/canvas/strips";
import { nodesStore } from "@/store/nodes";
import { arrangeWorkspace } from "./arrangeCanvas";
import { familiesSettled, withFamilyLaidOut } from "./families";
import { BOARD, FRAME, messyFamily, messyRecords, NOTE, ROOT, SUBS } from "./familyFixture";
import { groupLayoutIn } from "./groupLayoutNow";
import { overlap } from "./groupLayout";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));
let scene: readonly ExcalidrawElement[] = [];
vi.mock("./sceneAccess", () => ({ sceneAccess: () => ({ shown: false, elements: () => scene, write: (next: readonly ExcalidrawElement[]) => void (scene = next) }) }));

const get = (id: string) => scene.find((e) => e.id === id)!;
const from = (n: number) => Math.round(n) + 0;
/** Where each stands from the parent, the strip's once. */
const shape = () => [BOARD, NOTE, ...SUBS].map((id) => [id, from(get(id).x - get(ROOT).x), from(get(id).y - get(ROOT).y), get(id).width, get(id).height]);
const apart = () => {
  const ids = [ROOT, BOARD, NOTE, ...SUBS];
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(a), get(b)), `${a} ${b}`).toBe(0)));
};

beforeEach(() => {
  nodesStore.setState({ nodes: messyRecords(SUBS.filter((id) => !["k3", "k7"].includes(id))) as never });
  scene = familiesSettled(messyFamily(["k3", "k7"], { x: 900, y: 400 }));
});

describe("Arrange and a family's group", () => {
  it("moves it whole with the rest of the canvas, its strip as it was", () => {
    const before = shape();
    const other = messyFamily([], { x: -5000, y: -3000 }).filter((e) => e.id === ROOT).map((e) => ({ ...e, id: "lone", frameId: null }) as ExcalidrawElement);
    scene = [...scene, ...other];
    for (const undoable of [true, false]) {
      arrangeWorkspace("w", { undoable });
      expect(shape()).toEqual(before);
      expect(foldedIn(scene, ROOT)).toHaveLength(7);
      expect(withFamilyLaidOut(scene, ROOT)).toBeNull();
    }
  });

  it("lays its agents out one by one in the layout picked for it, none left folded", () => {
    expect(arrangeWorkspace("w", { only: [FRAME], layout: "grid", undoable: true })).toBe(true);
    expect(arrangedLayoutOf(get(FRAME))).toBe("grid");
    expect(scene.filter(isFoldedIn)).toEqual([]);
    for (const id of SUBS) expect(get(id).locked, id).toBe(false);
    expect(get("k2")).toMatchObject({ width: 280, height: 68 });
    apart();
  });

  it("gives it its family's layout back as a tree, which it is already with none", () => {
    const before = shape();
    expect(arrangeWorkspace("w", { only: [FRAME], layout: "tree", undoable: true })).toBe(false);
    arrangeWorkspace("w", { only: [FRAME], layout: "row", undoable: true });
    expect(arrangeWorkspace("w", { only: [FRAME], layout: "tree", undoable: true })).toBe(true);
    expect(shape().map(([id, , , w, h]) => [id, w, h])).toEqual(before.map(([id, , , w, h]) => [id, w, h]));
    expect(foldedIn(scene, ROOT)).toHaveLength(7);
    expect(groupLayoutIn(scene, FRAME, (id) => (nodesStore.getState().nodes[id]?.payload as { spawnedBy?: string } | undefined)?.spawnedBy ?? null, () => false)).toEqual({ layout: "tree", whose: "flowchart" });
  });
});
