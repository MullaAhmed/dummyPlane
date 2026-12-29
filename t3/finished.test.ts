import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { restOf } from "./finished";

interface Chat {
  id: string;
  group?: { id: string } | null;
  latestRun?: { status: string } | null;
  settledOverride?: string | null;
  settledAt?: string | null;
  unsettledAt?: string | null;
  pinnedAt?: string | null;
  says?: string;
}
const chat = (id: string, more: Partial<Chat> = {}): Chat => ({ id, group: { id: "g" }, latestRun: { status: "completed" }, ...more });
const parents = new Map([["ann", "boss"], ["bob", "boss"], ["cid", "boss"], ["dee", "boss"], ["dee1", "dee"]]);
const ids = (rows: readonly Chat[]) => rows.map(({ id }) => id);
const rest = (list: { active?: Chat[]; pinned?: Chat[]; settled?: Chat[] }, more: { open?: string; carded?: string[] } = {}) => {
  const { active = [], pinned = [], settled = [] } = list;
  return restOf(
    { active, pinned, settled, threads: [...pinned, ...active, ...settled] },
    { parents, carded: (id) => (more.carded ?? []).includes(id), statusOf: (one) => one.says ?? "ready", open: more.open ?? null },
  );
};

describe("the finished sub-agents of a family fold into one line at the end of their group", () => {
  it("in the family's order, after those still up; never the main chat, nor a chat of no family", () => {
    const { active, folded } = rest({ active: [chat("boss"), chat("ann"), chat("bob", { says: "working" }), chat("cid"), chat("lone", { group: null })] });
    expect(ids(active)).toEqual(["boss", "bob", "ann", "cid", "lone"]);
    expect([...folded]).toEqual(["ann", "cid"]);
  });

  it.each([
    ["at work", { says: "working" }],
    ["waiting for the person", { says: "input" }],
    ["failed", { says: "failed" }],
    ["stopped", { latestRun: { status: "interrupted" } }],
    ["never sent anything", { latestRun: null }],
  ])("one %s keeps its row", (_what, more) => {
    const { folded } = rest({ active: [chat("boss"), chat("ann", more), chat("bob"), chat("cid")] });
    expect([...folded]).toEqual(["bob", "cid"]);
  });

  it("the open chat keeps its row, and so does one whose own sub-agent is still up", () => {
    const rows = [chat("boss"), chat("ann"), chat("bob"), chat("cid"), chat("dee"), chat("dee1", { says: "working" })];
    const { active, folded } = rest({ active: rows }, { open: "ann" });
    expect([...folded]).toEqual(["bob", "cid"]);
    expect(ids(active)).toEqual(["boss", "ann", "dee", "dee1", "bob", "cid"]);
  });

  it("one alone keeps its row, and the page's own list comes back as it was", () => {
    const list = [chat("boss"), chat("ann"), chat("bob", { says: "working" })];
    const { active, folded } = rest({ active: list });
    expect(folded.size).toBe(0);
    expect(active).toBe(list);
  });

  it("in a pinned group too", () => {
    expect([...rest({ pinned: [chat("boss", { pinnedAt: "x" }), chat("ann"), chat("bob")] }).folded]).toEqual(["ann", "bob"]);
  });
});

describe("once the main chat is settled, the finished ones stand in Settled with it", () => {
  const boss = chat("boss", { settledOverride: "settled", settledAt: "2026-12-29T10:00:00Z" });
  const other = chat("other", { group: null, settledOverride: "settled" });

  it("right after it, one alone too; those still up stay above", () => {
    const { active, settled, folded, withRoot } = rest({ active: [chat("ann"), chat("bob", { says: "working" })], settled: [boss, other] });
    expect(ids(active)).toEqual(["bob"]);
    expect(ids(settled)).toEqual(["boss", "ann", "other"]);
    expect(folded.size).toBe(0);
    expect(withRoot.get("ann")).toBe(boss);
  });

  it("the main chat back, so are they, folded", () => {
    const { active, settled, folded } = rest({ active: [chat("boss", { settledOverride: "active" }), chat("ann"), chat("bob")], settled: [other] });
    expect(ids(active)).toEqual(["boss", "ann", "bob"]);
    expect([...folded]).toEqual(["ann", "bob"]);
    expect(ids(settled)).toEqual(["other"]);
  });

  it("a main chat the page has not loaded yet is an older settled one: they stand last, where it will come", () => {
    const { active, settled, withRoot } = rest({ active: [chat("ann"), chat("bob")], settled: [other] }, { carded: ["boss"] });
    expect(ids(active)).toEqual([]);
    expect(ids(settled)).toEqual(["other", "ann", "bob"]);
    expect(withRoot.get("ann")).toBeNull();
  });

  it("a main chat whose card was closed settles nobody", () => {
    expect(ids(rest({ active: [chat("ann"), chat("bob")] }).active)).toEqual(["ann", "bob"]);
  });

  it("one the person pinned stays up, and one they took out of Settled since stays out", () => {
    const pinned = chat("ann", { pinnedAt: "x" });
    const out = chat("bob", { settledOverride: "active", unsettledAt: "2026-12-29T11:00:00Z" });
    const before = chat("cid", { settledOverride: "active", unsettledAt: "2026-12-29T09:00:00Z" });
    const found = rest({ pinned: [pinned], active: [out, before], settled: [boss] });
    expect(ids(found.pinned)).toEqual(["ann"]);
    expect(ids(found.active)).toEqual(["bob"]);
    expect(ids(found.settled)).toEqual(["boss", "cid"]);
  });
});

describe("the page draws it", () => {
  const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
  const put = (file: string) => (patches[`apps/web/src/components/${file}`]?.edits ?? []).map(([, to]) => to).join("\n");

  it.each([
    ["the list asks who is finished, and shows one line for them", "Sidebar.tsx", ["?.restOf?.(", "<DpFinishedLine", "dpShort={"]],
    ["a group's line ends at the last row it shows, and what is of no group stands clear", "Sidebar.tsx", ["lastInGroup={dpEnds.has(threadKey)}", "dpRoomAbove={dpRoomAbove}"]],
    ["the group keeps whether it is open, and skips the hidden ones", "sidebar/SidebarThreadGroup.tsx", ["`finished:${", "aria-expanded={props.open}"]],
    ["a finished agent's row is one short line", "sidebar/SidebarThreadRow.tsx", ["props.dpShort"]],
  ])("%s", (_what, file, asks) => {
    for (const ask of asks) expect(put(file)).toContain(ask);
  });
});
