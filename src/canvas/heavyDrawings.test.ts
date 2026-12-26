import { expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { DRAWING_MOST, STROKE_LEAST } from "@/follower/editWire";
import { withHeavyDrawingsPlain } from "./heavyDrawings";

const drawing = (more: object) => ({ id: "d", type: "rectangle", x: 5, y: 6, width: 100, height: 100, strokeWidth: 1, fillStyle: "hachure", strokeStyle: "solid", ...more }) as unknown as ExcalidrawElement;

it("a saved drawing too large to hatch is filled whole, where it stands", () => {
  const huge = drawing({ width: 1e7, height: 1e7, strokeStyle: "dashed" });
  expect(withHeavyDrawingsPlain([huge])).toEqual([{ ...huge, fillStyle: "solid", strokeStyle: "solid" }]);
  const thin = drawing({ width: 50_000, height: 50_000, strokeWidth: 0.001 });
  expect(withHeavyDrawingsPlain([thin])[0]).toMatchObject({ fillStyle: "solid", width: 50_000 });
});

it("leaves every drawing a browser may make as it is, and the list itself", () => {
  const all = [drawing({}), drawing({ width: DRAWING_MOST, height: DRAWING_MOST, strokeWidth: STROKE_LEAST, strokeStyle: "dotted" }), drawing({ type: "embeddable", width: 1e7 })];
  expect(withHeavyDrawingsPlain(all)).toBe(all);
});
