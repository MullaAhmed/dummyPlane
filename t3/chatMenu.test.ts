import { describe, expect, it } from "vitest";
import { arranged, type ChatMenu, type MenuRow } from "./chatMenu";

/** What the page builds for the open chat (threadActionMenu.logic.ts), in its own order. */
const PAGE: MenuRow[] = [
  { id: "find", label: "Find in chat" },
  { id: "new-thread-on-branch", label: "New chat on main" },
  { id: "pin", label: "Pin" },
  { id: "settle", label: "Settle" },
  { id: "snooze", label: "Snooze", disabled: true, children: [{ id: "snooze:later", label: "Later" }] },
  { id: "rename", label: "Rename", separatorBefore: true },
  { id: "regenerate-title", label: "Regenerate title" },
  { id: "auto-settle", label: "Auto-settle behavior" },
  {
    id: "copy",
    label: "Copy",
    separatorBefore: true,
    children: [
      { id: "copy-thread-id", label: "Chat ID" },
      { id: "copy-thread", label: "Copy link" },
      { id: "copy-path", label: "Path" },
    ],
  },
  { id: "project-settings", label: "Project settings" },
  { id: "archive", label: "Archive", disabled: true, separatorBefore: true },
  { id: "dp-close", label: "Close" },
];
const APP: ChatMenu = {
  rows: [
    { id: "terminal.review", label: "Review changes" },
    { id: "terminal.note", label: "Quick note" },
    { id: "terminal.duplicate", label: "Duplicate" },
    { id: "terminal.copyDummyPlaneLink", label: "Copy link for agents" },
    { id: "terminal.link", label: "Link to an agent" },
    { id: "chat.restart", label: "Restart the chat", off: "It is at work: stop it first" },
    { id: "terminal.terminalView", label: "Terminal view" },
  ],
  off: { snooze: "It waits for your answer first", archive: "It is still working", "mark-unread": "It has no reply yet" },
};
const WORDS = { find: "Find in this chat", unsettle: "Reopen" };

/** The menu as read: its names, a hairline as a dash. */
const read = (rows: readonly MenuRow[]) => rows.flatMap((row) => (row.separatorBefore ? ["—", row.label] : [row.label]));

describe("a chat's menu in the view", () => {
  it("is the card's, in its order, a hairline between groups", () => {
    expect(read(arranged(PAGE, APP, WORDS))).toEqual([
      "Find in this chat",
      "Review changes",
      "Quick note",
      "—",
      "Rename",
      "Duplicate",
      "New chat on main",
      "—",
      "Pin",
      "Settle",
      "Snooze",
      "Mark unread",
      "Auto-settle behavior",
      "—",
      "Copy",
      "Link to an agent",
      "Project settings",
      "—",
      "Restart the chat",
      "Terminal view",
      "—",
      "Archive",
      "Close",
    ]);
  });

  it("copies the link, the link for agents, then what the page has", () => {
    const copy = arranged(PAGE, APP, WORDS).find((row) => row.id === "copy")!;
    expect(copy.children!.map((row) => row.label)).toEqual(["Copy link", "Copy link for agents", "Chat ID", "Path"]);
    expect(copy.children![1]!.id).toBe("dp-app:terminal.copyDummyPlaneLink");
  });

  it("says why under each greyed row, one the page left out too", () => {
    const rows = arranged(PAGE, APP, WORDS);
    expect(rows.filter((row) => row.disabled).map((row) => [row.label, row.why])).toEqual([
      ["Snooze", "It waits for your answer first"],
      ["Mark unread", "It has no reply yet"],
      ["Restart the chat", "It is at work: stop it first"],
      ["Archive", "It is still working"],
    ]);
    // A row that can be used says nothing.
    expect(rows.find((row) => row.id === "find")!.why).toBeUndefined();
  });

  it("never offers to write a title over the chat's name", () => {
    expect(arranged(PAGE, APP, WORDS).some((row) => row.id === "regenerate-title")).toBe(false);
    expect(arranged(PAGE, undefined, undefined).some((row) => row.id === "regenerate-title")).toBe(false);
  });

  it("in a paired browser has the order and none of the rows the app runs", () => {
    const rows = arranged(PAGE.filter((row) => row.id !== "dp-close"), undefined, WORDS);
    expect(read(rows)).toEqual(["Find in this chat", "—", "Rename", "New chat on main", "—", "Pin", "Settle", "Snooze", "Auto-settle behavior", "—", "Copy", "Project settings", "—", "Archive"]);
    expect(rows.some((row) => row.id.startsWith("dp-app:"))).toBe(false);
  });

  it("keeps a row of the page's that no group names, before the last group", () => {
    const rows = arranged([...PAGE, { id: "popout", label: "Pop out into window" }], APP, WORDS);
    expect(read(rows).slice(-4)).toEqual(["Pop out into window", "—", "Archive", "Close"]);
  });

  it("gives a row the card's glyph", () => {
    const glyphs = Object.fromEntries(arranged(PAGE, APP, WORDS).map((row) => [row.id, row.icon]));
    expect(glyphs).toMatchObject({ find: "search", pin: "pin", snooze: "moon", "dp-app:terminal.review": "file-diff", "dp-app:chat.restart": "rotate-cw", "dp-close": "x" });
  });
});
