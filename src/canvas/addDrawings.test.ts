import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { drawingsOf, placedAt } from "./addDrawings";

const shape = (id: string, extra: object = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 100, height: 40, groupIds: [], frameId: null, isDeleted: false, ...extra }) as unknown as ExcalidrawElement;
const node = (id: string, extra: object = {}) => shape(id, { type: "embeddable", link: `dummyplane://terminal/${id}`, customData: { kind: "terminal" }, ...extra });
const arrow = (id: string, from: string, to: string) => shape(id, { type: "arrow", startBinding: { elementId: from }, endBinding: { elementId: to } });
const ids = (elements: readonly ExcalidrawElement[]) => elements.map((e) => e.id);

describe("the drawings of a dropped file", () => {
  it("are what is drawn: no node, no wire to one, no group of nodes alone", () => {
    const file = [node("t1"), shape("a"), shape("b"), arrow("wire", "t1", "a"), arrow("line", "a", "b"), shape("team", { type: "frame" }), node("t2", { frameId: "team" }), shape("frame", { type: "frame" }), shape("c", { frameId: "frame" }), shape("gone", { isDeleted: true })];
    expect(ids(drawingsOf(file))).toEqual(["a", "b", "line", "frame", "c"]);
  });

  it("know a node by its link alone", () => {
    expect(drawingsOf([node("t1", { customData: undefined })])).toEqual([]);
  });
});

describe("placed on the canvas", () => {
  it("they are new elements that still name each other, their middle at the point", () => {
    const [a, b, line] = placedAt([shape("a", { groupIds: ["g"], customData: { kind: "x" }, text: "a" }), shape("b", { x: 300, groupIds: ["g"] }), arrow("l", "a", "b")], { x: 1000, y: 500 });
    expect(ids([a, b, line])).not.toContain("a");
    expect(new Set(ids([a, b, line])).size).toBe(3);
    expect(line).toMatchObject({ startBinding: { elementId: a.id }, endBinding: { elementId: b.id } });
    expect(a.groupIds).toEqual(b.groupIds);
    expect(a.groupIds).not.toEqual(["g"]);
    expect(a).toMatchObject({ x: 800, y: 480, text: "a", customData: undefined });
    expect(b).toMatchObject({ x: 1100, y: 480 });
  });
});
