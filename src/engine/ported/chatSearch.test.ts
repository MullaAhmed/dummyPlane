/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadSearch.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it, vi } from "vitest";
import { searchMessages } from "../manage/changes";
import { matchesTitle, rankChats, searchAll, type MessageHit } from "../manage/search";
import { byId, chat, NOW } from "./engineRow";

const now = Date.parse(NOW);
const found = (query: string, title: string) => matchesTitle(title, query);
const hit = (threadId: string): MessageHit => ({ threadId, source: "user", snippet: "needle", quality: 1 });

describe("searching the chats", () => {
  it("finds a title whatever its accents, case or kind of apostrophe", () => {
    expect(found("resume", "Résumé draft")).toBe(true);
    expect(found(" RÉSUMÉ ", "Resume draft")).toBe(true);
    expect(found("café", "Cafe\u0301 menu")).toBe(true);
    expect(found("team's", "The team\u2019s plan")).toBe(true);
    expect(found("istanbul", "İstanbul trip")).toBe(true);
    expect(found("", "Anything")).toBe(true);
    expect(found("invoice", "Résumé draft")).toBe(false);
  });

  it("takes every word in any order, and a quoted phrase as written", () => {
    const title = "Fix mobile sidebar scroll";
    expect(found("fix scroll", title)).toBe(true);
    expect(found("sidebar  fix", title)).toBe(true);
    expect(found('"mobile  sidebar"', title)).toBe(true);
    expect(found('"fix scroll"', title)).toBe(false);
    expect(found("fix invoice", title)).toBe(false);
  });

  it("lists a chat found by its title once, not again for its messages", () => {
    const chats = byId([chat("a", { title: "Work on search" }), chat("b", { title: "Providers" })]);
    const results = searchAll({ query: "work", chats, commands: [], messages: [hit("a"), hit("b"), hit("unknown")], now });
    expect(results.chats.map((one) => one.chat.id)).toEqual(["a"]);
    expect(results.messages.map((one) => one.threadId)).toEqual(["b"]);
  });

  it("leaves out sub-agents, side chats and archived chats", () => {
    const lineage = (relationshipToParent: string, sideChat = false) => ({
      lineage: { parentThreadId: "ok", relationshipToParent, rootThreadId: "ok", sideChat },
    });
    const rows = [
      chat("ok", { title: "needle" }),
      chat("sub", { title: "needle", ...lineage("subagent") }),
      chat("side", { title: "needle", ...lineage("fork", true) }),
      chat("archived", { title: "needle", archivedAt: NOW }),
    ];
    expect(rankChats(rows, "needle", now).map((one) => one.chat.id)).toEqual(["ok"]);
  });

  it("finds a chat by its project's name too", () => {
    const rows = [chat("local", { title: "Fix auth" }), chat("there", { title: "Fix auth", projectId: "project-2" })];
    const project = (one: { projectId: string }) => (one.projectId === "project-2" ? "example-project" : "other");
    expect(rankChats(rows, "example auth", now, project).map((one) => one.chat.id)).toEqual(["there"]);
  });

  it("asks the engine for messages only when the query is long enough, and keeps what it can read", async () => {
    const call = vi.fn(async () => ({ matches: [{ ...hit("a"), projectId: "project-1", messageCreatedAt: NOW }, { nothing: true }] }));
    expect(await searchMessages(call, " a ")).toEqual([]);
    expect(call).not.toHaveBeenCalled();
    expect(await searchMessages(call, " needle ")).toEqual([hit("a")]);
    expect(call).toHaveBeenCalledWith("orchestration.searchThreads", { query: "needle", limit: 50 });
  });
});
