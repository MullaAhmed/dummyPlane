import { describe, expect, it, vi } from "vitest";
import { engineRow } from "../ported/engineRow";
import { shellStore } from "../roster";
import { emptyShell } from "../shell";
import { threadCommand } from "../threadCommand";
import { archivedChats, chatChanges, loadArchive } from "./live";
import { markGating } from "../imports";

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

  it("keeps an archived chat for the archive and for Undo, though the list drops it", async () => {
    vi.mocked(threadCommand).mockImplementation(async (threadId, command) => {
      // As the engine does (seen on 0.1.16): archiving removes the chat from its list, unarchiving adds it again.
      const { shell } = shellStore.getState();
      const records = { ...shell.records };
      if (command.type === "thread.archive") delete records[threadId];
      if (command.type === "thread.unarchive") records[threadId] = engineRow(threadId);
      shellStore.setState({ shell: { ...shell, records } });
    });
    shellStore.setState({ shell: { ...emptyShell, records: { b: engineRow("b") } } });
    const result = await chatChanges.change(["b"], { type: "archive" });
    expect(archivedChats().map((chat) => chat.id)).toEqual(["b"]);
    expect((await result.undo?.())?.done).toEqual(["b"]);
    expect(archivedChats()).toEqual([]);
    expect(chatChanges.view().b.archivedAt).toBeNull();
    // Removed from the list later on, it does not come back from what was kept here.
    shellStore.setState({ shell: { ...emptyShell } });
    expect(chatChanges.view().b).toBeUndefined();
  });

  it("shows no import the gate did not set up, open or archived, and does nothing to it: no Restore from the archive, no pin", async () => {
    vi.mocked(threadCommand).mockReset().mockResolvedValue(undefined);
    // The engine's import of a project brings its sessions in full access on its own instance, a dummyPlane chat's own among them.
    const held = engineRow("import:claudeAgent:11111111-2222-4333-8444-555555555555", { modelSelection: { instanceId: "claudeAgent", model: "m" } });
    const archivedHeld = engineRow("import:claudeAgent:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", { modelSelection: { instanceId: "claudeAgent", model: "m" }, archivedAt: then });
    // A terminal carried into a chat: its import stands on its kit.
    const carried = engineRow("import:claudeAgent:cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee", { modelSelection: { instanceId: "dp-kit", model: "m" } });
    shellStore.setState({ shell: { ...emptyShell, records: { [held.id as string]: held, [carried.id as string]: carried }, archived: { [archivedHeld.id as string]: archivedHeld } } });
    expect(Object.keys(chatChanges.view())).toEqual([carried.id]);
    expect(archivedChats()).toEqual([]);
    await chatChanges.change([archivedHeld.id as string], { type: "unarchive" });
    await chatChanges.change([held.id as string], { type: "pin" });
    expect(threadCommand).not.toHaveBeenCalled();
    // While one is being carried over, it is in no list either: it gets its card.
    markGating(carried.id as string, true);
    try {
      expect(chatChanges.view()[carried.id as string]).toBeUndefined();
    } finally {
      markGating(carried.id as string, false);
    }
    expect(chatChanges.view()[carried.id as string]).toBeDefined();
  });
});
