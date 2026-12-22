import { expect, it } from "vitest";
import type { SceneFrame } from "@/canvas/groups";
import { groupChange, groupFor, groupIdOf } from "./chatGroups";

const frame = (id: string, name: string, memberIds: string[]): SceneFrame =>
  ({ id, name, x: 0, y: 0, width: 100, height: 100, group: { folded: false }, memberIds }) as unknown as SceneFrame;

it("puts a card's chat in its canvas group, by the group's name", () => {
  const frames = [frame("f1", "Research", ["a"]), frame("f2", "", ["b"])];
  expect(groupFor(frames, "a", "Group")).toEqual({ id: "dp-f1", name: "Research" });
  expect(groupFor(frames, "b", "Group")).toEqual({ id: "dp-f2", name: "Group" });
  expect(groupFor(frames, "c", "Group")).toBeNull();
});

it("keeps to the engine's limits on a group", () => {
  expect(groupIdOf("a b/c")).toBe("dp-a_b_c");
  expect(groupIdOf("x".repeat(100))).toHaveLength(64);
  expect(groupFor([frame("f", `one\ntwo${"z".repeat(100)}`, ["a"])], "a", "Group")?.name).toMatch(/^one twoz+$/);
  expect(groupFor([frame("f", `one\ntwo${"z".repeat(100)}`, ["a"])], "a", "Group")?.name).toHaveLength(80);
});

it("sends only what changes, and leaves a group the person made on a card in none", () => {
  const ours = { id: "dp-f1", name: "Research" };
  expect(groupChange(null, ours)).toEqual(ours);
  expect(groupChange(ours, ours)).toBeUndefined();
  expect(groupChange(ours, { ...ours, name: "Review" })).toEqual({ ...ours, name: "Review" });
  expect(groupChange(ours, null)).toBeNull();
  expect(groupChange({ id: "mine", name: "Mine" }, null)).toBeUndefined();
  expect(groupChange({ id: "mine", name: "Mine" }, ours)).toEqual(ours);
  expect(groupChange(null, null)).toBeUndefined();
});
