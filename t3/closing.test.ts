import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closingDoors } from "./closing";

const menu = [
  { id: "archive", label: "Archive", separatorBefore: true },
  { id: "delete", label: "Delete…", destructive: true, icon: "trash" },
];
const doors = (inWindow = true) => {
  const tell = vi.fn();
  return { tell, ...closingDoors({ hasCard: (id) => id.startsWith("card"), inWindow, tell, word: () => "Close" }) };
};

describe("the end of a chat's menus", () => {
  it("is Close for a chat with a card, by an id of its own: a card closed meanwhile never turns the press into a delete", () => {
    expect(doors().closingItems(menu, ["card-a"])).toEqual([menu[0], { id: "dp-close", label: "Close", destructive: true, icon: "x" }]);
  });

  it("is upstream's Delete for a chat with no card", () => {
    expect(doors().closingItems(menu, ["closed"])).toBe(menu);
  });

  it("counts those it closes, of several rows", () => {
    expect(doors().closingItems(menu, ["card-a", "closed", "card-b"], true)[1]).toMatchObject({ id: "dp-close", label: "Close (2)" });
  });

  it("offers neither in a browser: no window beside it asks the question", () => {
    expect(doors(false).closingItems(menu, ["card-a"])).toEqual([menu[0]]);
    expect(doors(false).closingItems(menu, ["closed"])).toBe(menu);
  });

  it("asks the app to close those with a card, all at once", () => {
    const { closeChats, tell } = doors();
    closeChats(["card-a", "closed", "card-b"]);
    expect(tell).toHaveBeenCalledExactlyOnceWith({ close: ["card-a", "card-b"] });
  });
});

describe("a message that would first decline what the chat asks", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("asks the app whether it may go, and hears each answer on its own", async () => {
    const { maySend, heardMaySend, tell } = doors();
    const [first, second] = [maySend("card-a"), maySend("card-b")];
    const asks = tell.mock.calls.map(([said]) => (said as { maySend: { ask: number } }).maySend.ask);
    heardMaySend({ ask: asks[1], why: "Answer dummyPlane's question first" });
    heardMaySend({ ask: asks[0], why: null });
    expect([await first, await second]).toEqual([null, "Answer dummyPlane's question first"]);
  });

  it("does not go when the app says nothing", async () => {
    const said = doors().maySend("card-a");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await said).toMatch(/did not answer/);
  });
});

describe("the patches", () => {
  const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
  const edits = (file: string) => patches[`apps/web/src/${file}`]?.edits ?? [];

  it("send no detach before a delete: the engine's delete ends the session itself, and a refused one stops nothing", () => {
    const cut = edits("hooks/useThreadActions.ts").find(([find]) => find.includes("await stopThreadSession("));
    expect(cut).toBeDefined();
    expect(cut![1]).not.toContain("stopThreadSession(");
  });

  it("ask before the approvals are declined", () => {
    const [[find, replace]] = edits("components/chat/useComposerSend.ts");
    expect(find).toContain("const draftBeforeDecline");
    expect(replace.indexOf("maySend")).toBeLessThan(replace.indexOf("const draftBeforeDecline"));
  });

  it("cover each way to Delete", () => {
    for (const file of ["components/threadActionMenu.logic.ts", "components/Sidebar.tsx", "hooks/useThreadActionMenu.ts", "components/settings/ArchivedThreadsPanel.tsx"])
      expect(JSON.stringify(edits(file)), file).toMatch(/closingItems|closeChats/);
  });
});
