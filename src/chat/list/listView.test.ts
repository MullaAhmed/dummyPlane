import { describe, expect, it } from "vitest";
import { chatSections, type ListedSection } from "./listView";
import { asking, chat, minutesAgo, NOW } from "./testChats";
import { rowTime, snoozeWords, stateWord } from "./words";

const LAUNCH = { id: "g", name: "Launch" };
const read = (sections: readonly ListedSection[]) => Object.fromEntries(sections.map(({ id, blocks }) => [id, blocks.map(({ group, rows }) => `${group ? `${group.name}: ` : ""}${rows.map((row) => row.chat.id).join(" ")}`)]));

describe("the sections of the chat list", () => {
  it("takes what waits for the person, or failed unseen, out of the active ones and of their group", () => {
    const { sections, order } = chatSections(
      [
        chat("rest", { createdAt: minutesAgo(400) }),
        chat("asks", { ...asking(), group: LAUNCH }),
        chat("failed", { status: "failed", lastVisitedAt: minutesAgo(90) }),
        chat("failedSeen", { status: "failed", createdAt: minutesAgo(350) }),
        chat("grouped", { group: LAUNCH }),
      ],
      { now: NOW },
    );
    const drawn = read(sections);
    expect(Object.keys(drawn)).toEqual(["needs", "active"]);
    expect(drawn.needs.join(" ").split(" ").sort()).toEqual(["asks", "failed"]);
    expect(drawn.active).toContain("Launch: grouped");
    // What a range of picked chats and the arrow keys walk is what is drawn, in its order.
    expect(order).toEqual(sections.flatMap(({ blocks }) => blocks.flatMap(({ rows }) => rows.map((row) => row.chat.id))));
  });

  it("keeps a pinned chat in its place when it asks: its state says it", () => {
    const { sections } = chatSections([chat("pinned", { ...asking(), pinnedAt: minutesAgo(10) }), chat("other")], { now: NOW });
    expect(read(sections)).toEqual({ pinned: ["pinned"], active: ["other"] });
  });

  it("counts every settled chat, those not shown yet included", () => {
    const settled = Array.from({ length: 5 }, (_, i) => chat(`s${i}`, { settled: true, settledAt: minutesAgo(i) }));
    const { sections, olderSettled } = chatSections(settled, { now: NOW, settledShown: 2 });
    expect([sections[0].count, sections[0].blocks[0].rows.length, olderSettled]).toEqual([5, 2, 3]);
  });

  it("gives each chat its card's agent and board column", () => {
    const { sections } = chatSections([chat("a")], { now: NOW }, { a: { nodeId: "n", name: "Quill", column: "Review" } });
    expect(sections[0].blocks[0].rows[0].card).toEqual({ nodeId: "n", name: "Quill", column: "Review" });
  });
});

describe("what a row says", () => {
  const rowOf = (more: Parameters<typeof chat>[1]) => chatSections([chat("a", more)], { now: NOW }).sections[0].blocks[0].rows[0];
  const said = (more: Parameters<typeof chat>[1]) => [stateWord(rowOf(more), NOW), rowTime(rowOf(more), NOW)];

  it("names what it asks, else what it does, and since when", () => {
    expect(said(asking())).toEqual(["Wants to run a command", "2 min"]);
    expect(said(asking("file-change"))).toEqual(["Wants to change a file", "2 min"]);
    expect(said(asking("user_input"))).toEqual(["Has a question", "2 min"]);
    expect(said({ status: "running", runStartedAt: minutesAgo(5), runCompletedAt: null })).toEqual(["Working", "5 min"]);
    expect(said({ status: "failed" })).toEqual(["Failed", "1 h"]);
    expect(said({})).toEqual(["Ready", "1 h"]);
    expect(said({ settled: true, settledAt: minutesAgo(60 * 50) })).toEqual(["Settled", "2 d"]);
  });

  it("says when a snoozed one wakes, or that the person does it", () => {
    const until = (snoozedUntil: string) => said({ snoozedAt: minutesAgo(1), snoozedUntil });
    expect(until(minutesAgo(-180))).toEqual(["Snoozed", "in 3 h"]);
    expect(until("9999-12-31T23:59:59.000Z")).toEqual(["Snoozed", "until you wake it"]);
  });

  it("names each time of the snooze menu, with its hour", () => {
    const until = new Date(2026, 11, 21, 9).toISOString();
    expect(snoozeWords({ id: "a", until, setting: { kind: "after", minutes: 180 }, daysAhead: 0 })).toEqual({ name: "In 3 hours", time: "09:00" });
    expect(snoozeWords({ id: "m", until, setting: { kind: "at", day: "monday", time: "09:00" }, daysAhead: 4 }).name).toBe("Next Monday");
    expect(snoozeWords({ id: "i", until, setting: null, daysAhead: 0 })).toEqual({ name: "Until you wake it", time: "" });
  });
});
