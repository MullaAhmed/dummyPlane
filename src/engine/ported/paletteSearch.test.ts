/*
 * Cases ported from upstream v0.1.16, packages/shared/src/paletteSearch.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import type { ListChat } from "../manage/chat";
import { matchRanges, rankChats, rankCommands, rankMessages, searchAll } from "../manage/search";
import { byId, chat, NOW } from "./engineRow";

const now = Date.parse(NOW);
const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(now - days * DAY).toISOString();
/** A chat named `title`, last active `days` ago. */
const named = (title: string, days = 30, more: Record<string, unknown> = {}) => chat(title, { createdAt: ago(days), ...more });
const titles = (query: string, chats: ListChat[]) => rankChats(chats, query, now, () => "example-project").map((hit) => hit.chat.title);
const opens = (score: number, picks: { query: string; at: number }[] = []) => ({ opens: { openedAt: now - DAY, score, picks } });

describe("ranking a search", () => {
  it("puts whole words over word starts over matches inside a word", () => {
    const rows = [named("Fix oauth redirect", 0), named("Authentication cleanup"), named("Share auth across worktrees")];
    expect(titles("auth", rows)).toEqual(["Share auth across worktrees", "Authentication cleanup", "Fix oauth redirect"]);
  });

  it("takes camel case, dashes, paths and digits as word starts, and finds short words only there", () => {
    expect(matchRanges("useThreadSearch hook", "search")).toEqual([{ start: 9, end: 15 }]);
    expect(matchRanges("fix/sidebar-perf", "perf")).toEqual([{ start: 12, end: 16 }]);
    expect(matchRanges("Upgrade to pnpm12", "12")).toEqual([{ start: 15, end: 17 }]);
    expect(matchRanges("Fix JSONSchema parsing", "sch")).toEqual([{ start: 8, end: 11 }]);
    expect(titles("ci", [named("Decision log")])).toEqual([]);
  });

  it("lets recent activity and frequent opens decide between equal matches", () => {
    expect(titles("goldbug", [named("Goldbug epilogue", 20), named("Goldbug processes", 1)])).toEqual(["Goldbug processes", "Goldbug epilogue"]);
    expect(titles("goldbug", [named("Goldbug processes", 1), named("Goldbug notes", 40, opens(12))])).toEqual(["Goldbug notes", "Goldbug processes"]);
  });

  it("puts first the chat that was picked for this query before", () => {
    const picked = named("Goldbug old", 60, opens(1, [{ query: "goldbug", at: now - DAY }]));
    expect(titles(" Goldbug ", [named("Goldbug new", 0), picked])).toEqual(["Goldbug old", "Goldbug new"]);
  });

  it("needs every word somewhere, and does not join words from unrelated places", () => {
    const rows = [named("Weekly notes", 1, { branch: "perf/cold-starts" })];
    expect(titles("example perf", rows)).toEqual(["Weekly notes"]);
    expect(titles("perf invoice", rows)).toEqual([]);
    expect(titles("fix ci", [named("Certificate request", 1, { tags: ["fix"], branch: "ci-speedups" })])).toEqual([]);
  });

  it("puts a pinned chat ahead and a settled one behind, between equals", () => {
    const rows = [named("Triage done", 2, { settledOverride: "settled" }), named("Triage now", 2), named("Triage kept", 2, { pinnedAt: NOW })];
    expect(titles("triage", rows)).toEqual(["Triage kept", "Triage now", "Triage done"]);
  });

  it("matches a phrase in quotes only as whole words together", () => {
    expect(titles('"sidebar lag"', [named("Fix sidebar lag"), named("Sidebar scroll lag"), named("Sidebar lagging")])).toEqual(["Fix sidebar lag"]);
  });

  it("ranks the person's own message above the agent's mentions of it", () => {
    const chats = byId([named("Codebase tour"), named("Search notes")]);
    const hits = [
      { threadId: "Codebase tour", source: "assistant", snippet: "search", quality: 1 },
      { threadId: "Search notes", source: "user", snippet: "search", quality: 1 },
    ];
    expect(rankMessages(hits, chats, "search", now).map((hit) => hit.threadId)).toEqual(["Search notes", "Codebase tour"]);
  });

  it("puts the group with the best match first", () => {
    const chats = byId([named("Settings sync rewrite")]);
    const order = (query: string, title: string) => searchAll({ query, chats, commands: [{ id: "c", title }], messages: [], now }).order;
    expect(order("settings", "Open settings")).toEqual(["commands", "chats"]);
    expect(order("sync", "Open settings")).toEqual(["chats"]);
    expect(order("set", "Reset layout")).toEqual(["chats", "commands"]);
  });

  it("ranks commands by their name before their keywords, loosely typed", () => {
    const commands = [
      { id: "new", title: "New chat" },
      { id: "settings", title: "Open settings", keywords: ["preferences"] },
      { id: "sync", title: "Preferences sync" },
    ];
    const ranked = (query: string) => rankCommands(commands, query).map((command) => command.id);
    expect(ranked("pref")).toEqual(["sync", "settings"]);
    expect(ranked("nchat")).toEqual(["new"]);
    expect(ranked("")).toEqual(["new", "settings", "sync"]);
  });
});
