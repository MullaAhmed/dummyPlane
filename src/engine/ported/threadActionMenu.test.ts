/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/threadActionMenu.logic.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import type { ListChat } from "../manage/chat";
import { menuFor, type MenuId } from "../manage/menu";
import { chat, NOW } from "./engineRow";

const menu = (chats: ListChat[], groupsOn = true) => menuFor(chats, { now: NOW, groupsOn });
const offered = (chats: ListChat[]) => menu(chats).map((item) => item.id);
const item = (chats: ListChat[], id: MenuId, groupsOn = true) => menu(chats, groupsOn).find((one) => one.id === id);

describe("what a chat's menu offers", () => {
  it("is the opposite of what is already so, and for several only to those it would change", () => {
    const put = [chat("a", { pinnedAt: NOW, snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: NOW })];
    expect(offered(put)).toEqual(expect.arrayContaining(["unpin", "unsnooze"]));
    expect(offered(put)).not.toContain("pin");
    expect(offered(put)).not.toContain("snooze");
    const over = [chat("b", { settledOverride: "settled", settledAt: NOW })];
    expect(offered(over)).toContain("unsettle");
    expect(offered(over)).not.toContain("settle");
    const two = [chat("c"), chat("d", { pinnedAt: NOW })];
    expect([item(two, "pin")?.ids, item(two, "unpin")?.ids]).toEqual([["c"], ["d"]]);
  });

  it("greys settle and snooze on a chat that waits for an approval, saying why", () => {
    const asks = [chat("a", { status: "waiting", pendingRuntimeRequest: { id: "r", kind: "command", createdAt: NOW } })];
    expect([item(asks, "settle")?.disabled, item(asks, "snooze")?.disabled]).toEqual(["request", "request"]);
  });

  it("greys archive and delete while a chat works", () => {
    const busy = [chat("a", { status: "running" })];
    expect([item(busy, "archive")?.disabled, item(busy, "delete")?.disabled]).toEqual(["working", "working"]);
    expect(item([chat("b")], "archive")?.disabled).toBeNull();
  });

  it("greys marking unread while a chat works, one that has replied before too", () => {
    expect(item([chat("a", { status: "running", latestRunCompletedAt: NOW })], "markUnread")?.disabled).toBe("working");
    expect(item([chat("b", { latestRunCompletedAt: NOW })], "markUnread")?.disabled).toBeNull();
  });

  it("greys what cannot be done yet: groups while the engine has them off, marking unread before any reply", () => {
    const fresh = [chat("a")];
    expect(item(fresh, "group", false)?.disabled).toBe("groupsOff");
    expect(item(fresh, "group")?.disabled).toBeNull();
    expect(item(fresh, "markUnread")?.disabled).toBe("noReply");
  });
});
