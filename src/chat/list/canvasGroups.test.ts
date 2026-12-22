import { expect, it } from "vitest";
import { menuFor } from "@/engine/manage/menu";
import { chatSections } from "./listView";
import { chat, minutesAgo, NOW } from "./testChats";

// A chat's group is its card's canvas group (`@/chat/chatGroups`): the list draws it as the canvas has it.
const TEAM = { id: "dp-f1", name: "Team" };

it("draws a canvas group's chats together, each sub-agent under its parent", () => {
  const settled = (minutes: number) => ({ settled: true, settledAt: minutesAgo(minutes) });
  const { sections, order } = chatSections(
    [
      chat("child", { group: TEAM, ...settled(1) }),
      chat("loose", settled(2)),
      chat("lead", { group: TEAM, ...settled(3) }),
      chat("grandchild", { group: TEAM, ...settled(4) }),
      chat("other", settled(5)),
    ],
    { now: NOW },
    { lead: { nodeId: "n1", name: "Lead" }, child: { nodeId: "n2", name: "Child", parent: "lead" }, grandchild: { nodeId: "n3", name: "Grand", parent: "child" } },
  );
  const blocks = sections.flatMap((section) => section.blocks);
  expect(blocks.map(({ group, rows }) => [group?.name ?? null, rows.map((row) => [row.chat.id, row.depth ?? 0])])).toEqual([
    ["Team", [["lead", 0], ["child", 1], ["grandchild", 2]]],
    [null, [["loose", 0], ["other", 0]]],
  ]);
  // The arrow keys walk the list as drawn.
  expect(order).toEqual(["lead", "child", "grandchild", "loose", "other"]);
});

it("keeps a sub-agent whose parent is elsewhere in its place, and a loop of parents whole", () => {
  const { sections } = chatSections(
    [chat("a", { group: TEAM }), chat("b", { group: TEAM, createdAt: minutesAgo(30) })],
    { now: NOW },
    { a: { nodeId: "n1", name: "A", parent: "b" }, b: { nodeId: "n2", name: "B", parent: "a" } },
  );
  const rows = sections.flatMap((section) => section.blocks.flatMap((block) => block.rows));
  expect(rows.map((row) => row.chat.id).sort()).toEqual(["a", "b"]);
});

it("offers no group in the list for a chat with a card: the canvas groups it", () => {
  const ids = (items: ReturnType<typeof menuFor>) => items.map((item) => item.id);
  const grouped = chat("a", { group: TEAM });
  expect(ids(menuFor([grouped], { now: NOW, groupsOn: true, onCanvas: () => true }))).not.toContain("group");
  expect(ids(menuFor([grouped], { now: NOW, groupsOn: true, onCanvas: () => true }))).not.toContain("ungroup");
  expect(ids(menuFor([grouped], { now: NOW, groupsOn: true, onCanvas: () => false }))).toEqual(expect.arrayContaining(["group", "ungroup"]));
});
