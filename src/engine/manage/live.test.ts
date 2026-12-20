import { describe, expect, it, vi } from "vitest";
import { engineRow } from "../ported/engineRow";
import { shellStore } from "../roster";
import { emptyShell } from "../shell";
import { threadCommand } from "../threadCommand";
import { archivedChats, chatChanges, loadArchive } from "./live";

const then = "2026-04-02T09:00:00.000Z";

vi.mock("../threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));
vi.mock("../link", () => ({
  engineLink: { connection: { call: vi.fn(async () => ({ threads: [{ id: "old", title: "old", archivedAt: "2026-04-02T09:00:00.000Z" }] })) } },
}));

describe("managing chats, wired to the engine", () => {
  it("reads the engine's list and sends each change by its thread", async () => {
    const records = { a: engineRow("a") };
    shellStore.setState({ shell: { ...emptyShell, records } });
    expect(chatChanges.view().a).toMatchObject({ id: "a", pinnedAt: null });
    expect(chatChanges.view()).toBe(chatChanges.view());
    await chatChanges.change(["a"], { type: "pin" });
    expect(threadCommand).toHaveBeenCalledWith("a", { type: "thread.pin" });
    expect(chatChanges.view().a.pinnedAt).not.toBeNull();
  });

  it("brings in the archive when asked, and drops a chat deleted from it", async () => {
    expect(archivedChats()).toEqual([]);
    await loadArchive();
    expect(archivedChats().map((chat) => [chat.id, chat.archivedAt])).toEqual([["old", then]]);
    await chatChanges.change(["old"], { type: "delete" });
    expect(archivedChats()).toEqual([]);
  });
});
