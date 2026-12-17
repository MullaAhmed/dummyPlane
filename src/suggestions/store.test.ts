// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { memoryFingerprint, memoryItemFingerprint, pluginFingerprint } from "./fingerprint";
import { readProjectSuggestions } from "./read";
import { decideMemoryItem, decideSuggestion, endFollowUp, fileSuggestion, loadSuggestions, onFiled, pruned, resetSuggestions, restoreSuggestion, suggestionsStore, type SuggestionInput } from "./store";
import { MAX_DECIDED, MAX_KITS, MAX_WAITING, suggestionsKey, type MemoryItem, type ProjectSuggestions } from "./types";

let settings: Record<string, unknown>;

beforeEach(() => {
  resetSuggestions();
  settings = {};
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    if (command === "get_setting") return settings[args.key as string] ?? null;
    if (command === "set_setting") {
      settings[args.key as string] = args.value;
      return null;
    }
    return null;
  });
});

afterEach(() => clearMocks());

const plugin = (id: string, over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  kind: "plugin",
  title: `Install ${id}`,
  why: "It would have saved work",
  evidence: [],
  draft: { kind: "plugin", plugin: id },
  source: "agent",
  by: "Hulk",
  agentId: "hulk",
  fingerprint: pluginFingerprint(id),
  ...over,
});

const memory = (items: MemoryItem[]): SuggestionInput => {
  const states = items.map((item) => ({ item, fingerprint: memoryItemFingerprint(item), status: "new" as const }));
  return { kind: "memory", title: "Memory edits", why: "Duplicates", evidence: [], draft: { kind: "memory", items: states }, source: "agent", fingerprint: memoryFingerprint(states.map((s) => s.fingerprint)) };
};

const saved = () => readProjectSuggestions(settings[suggestionsKey("p1")]).value;

describe("filing", () => {
  it("files a suggestion and saves it under the project's key", async () => {
    const outcome = await fileSuggestion("p1", plugin("lint@tools"));
    expect("filed" in outcome && outcome.filed.status).toBe("new");
    expect(saved().items.map((s) => s.title)).toEqual(["Install lint@tools"]);
  });

  it("refuses the same fingerprint while it waits, and forever once decided", async () => {
    const first = await fileSuggestion("p1", plugin("lint@tools"));
    expect(await fileSuggestion("p1", plugin("LINT@tools"))).toEqual({ refused: "waiting" });
    const id = "filed" in first ? first.filed.id : "";
    await decideSuggestion("p1", id, "dismissed");
    expect(await fileSuggestion("p1", plugin("lint@tools"))).toEqual({ refused: "dismissed" });
    const other = await fileSuggestion("p1", plugin("fmt@tools"));
    await decideSuggestion("p1", "filed" in other ? other.filed.id : "", "accepted");
    expect(await fileSuggestion("p1", plugin("fmt@tools"))).toEqual({ refused: "accepted" });
    // Another project is another inbox.
    expect("filed" in (await fileSuggestion("p2", plugin("lint@tools")))).toBe(true);
  });

  it("refuses past the waiting cap", async () => {
    for (let i = 0; i < MAX_WAITING; i++) await fileSuggestion("p1", plugin(`p${i}@x`));
    expect(await fileSuggestion("p1", plugin("one-more@x"))).toEqual({ refused: "tooMany" });
  });

  it("keeps only the memory edits never seen, and refuses one with none left", async () => {
    const add: MemoryItem = { op: "add", text: "Use pnpm 10", about: "tooling" };
    const forget: MemoryItem = { op: "forget", fact: { name: "old", version: "v1" }, why: "stale" };
    await fileSuggestion("p1", memory([add]));
    const second = await fileSuggestion("p1", memory([{ ...add, text: "use  PNPM 10" }, forget]));
    expect("filed" in second && second.filed.draft.kind === "memory" && second.filed.draft.items.map((i) => i.item.op)).toEqual(["forget"]);
    expect(await fileSuggestion("p1", memory([add, forget]))).toEqual({ refused: "waiting" });
  });

  it("tells each listener once per suggestion filed", async () => {
    const heard = vi.fn();
    onFiled(heard);
    await fileSuggestion("p1", plugin("a@x"));
    await fileSuggestion("p1", plugin("a@x"));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0][0]).toBe("p1");
  });
});

describe("deciding", () => {
  it("decides a memory suggestion edit by edit, and leaves the inbox once all are decided", async () => {
    const a: MemoryItem = { op: "add", text: "One", about: "x" };
    const b: MemoryItem = { op: "add", text: "Two", about: "x" };
    const filed = await fileSuggestion("p1", memory([a, b]));
    const id = "filed" in filed ? filed.filed.id : "";
    await decideMemoryItem("p1", id, memoryItemFingerprint(a), "dismissed");
    expect(suggestionsStore.getState().byProject.p1.items).toHaveLength(1);
    await decideMemoryItem("p1", id, memoryItemFingerprint(b), "accepted");
    expect(suggestionsStore.getState().byProject.p1.items).toHaveLength(0);
    const decided = saved().decided;
    expect(decided.find((d) => d.fingerprint === memoryItemFingerprint(a))?.status).toBe("dismissed");
    expect(decided[decided.length - 1]?.status).toBe("accepted");
  });

  it("brings a decided suggestion back on restore, its records forgotten", async () => {
    const filed = await fileSuggestion("p1", plugin("a@x"));
    if (!("filed" in filed)) throw new Error("not filed");
    await decideSuggestion("p1", filed.filed.id, "dismissed");
    await restoreSuggestion("p1", filed.filed);
    expect(saved().items.map((s) => s.id)).toEqual([filed.filed.id]);
    expect(saved().decided).toEqual([]);
  });

  it("keeps an accepted suggestion with a follow-up until it is answered", async () => {
    const filed = await fileSuggestion("p1", plugin("a@x"));
    const id = "filed" in filed ? filed.filed.id : "";
    await decideSuggestion("p1", id, "accepted", "facts");
    expect(saved().items[0]).toMatchObject({ status: "accepted", followUp: "facts" });
    expect(await fileSuggestion("p1", plugin("a@x"))).toEqual({ refused: "accepted" });
    await endFollowUp("p1", id);
    expect(saved().items).toEqual([]);
  });

  it("reads what was saved on the next load", async () => {
    await fileSuggestion("p1", plugin("a@x"));
    resetSuggestions();
    expect((await loadSuggestions("p1")).items).toHaveLength(1);
  });
});

describe("caps", () => {
  it("drops the oldest decided records and the least recent tallies", () => {
    const value: ProjectSuggestions = {
      items: [],
      decided: Array.from({ length: MAX_DECIDED + 5 }, (_, i) => ({ fingerprint: `f${i}`, kind: "plugin" as const, title: "", status: "dismissed" as const, at: i })),
      kits: Object.fromEntries(Array.from({ length: MAX_KITS + 3 }, (_, i) => [`k${i}`, { agent: "claude" as const, skills: [], plugins: [], mcpServers: [], count: 1, titles: [], first: i, last: i }])),
      teams: {},
    };
    const capped = pruned(value);
    expect(capped.decided).toHaveLength(MAX_DECIDED);
    expect(capped.decided[0].fingerprint).toBe("f5");
    expect(Object.keys(capped.kits)).toHaveLength(MAX_KITS);
    expect(capped.kits.k0).toBeUndefined();
  });
});
