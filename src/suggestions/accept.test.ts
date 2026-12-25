// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { presetProposalsStore, resetProposals } from "@/agentPresets/proposals";
import { showProposal } from "@/agentPresets/presetsIntentStore";
import { agentPresetsStore } from "@/agentPresets/store";
import { showFleetType } from "@/fleetTypes/fleetTypesIntentStore";
import { fleetTypesStore } from "@/fleetTypes/store";
import { installPresetPlugin } from "@/agentPresets/installPlugin";
import type { Fact } from "@/memory/ipc";
import { openNewSkill } from "./skillsAdapter";
import { acceptAllMemory, acceptMemoryItem, acceptSuggestion, answerFollowUp, dismissSuggestion } from "./accept";
import { memoryFingerprint, memoryItemFingerprint, pluginFingerprint } from "./fingerprint";
import { fileSuggestion, resetSuggestions, suggestionsStore, type SuggestionInput } from "./store";
import type { MemoryItem } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() });
  return { toast };
});
vi.mock("@/lib/errorToast", () => ({ toastError: vi.fn() }));
vi.mock("@/agentPresets/presetsIntentStore", () => ({ showProposal: vi.fn() }));
vi.mock("@/fleetTypes/fleetTypesIntentStore", () => ({ showFleetType: vi.fn() }));
vi.mock("@/agentPresets/installPlugin", () => ({ installPresetPlugin: vi.fn(async () => "term-1"), canInstallPlugin: (id: string) => /^[\w.-]+(@[\w.-]+)?$/.test(id) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("./skillsAdapter", () => ({ openNewSkill: vi.fn(), projectSkillNames: vi.fn(async () => []) }));

let settings: Record<string, unknown>;
let disk: Record<string, Omit<Fact, "name" | "version">>;
let instructions: string | null;
const versionOf = (name: string) => `v:${JSON.stringify(disk[name])}`;
const insVersion = () => `i:${instructions}`;

beforeEach(() => {
  resetSuggestions();
  resetProposals();
  agentPresetsStore.setState({ byProject: {}, status: {} });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  vi.mocked(toast.success).mockClear();
  settings = {};
  disk = {};
  instructions = null;
  mockIPC((command, raw) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    const name = args.name as string;
    switch (command) {
      case "get_setting":
        return settings[args.key as string] ?? null;
      case "set_setting":
        settings[args.key as string] = args.value;
        return null;
      case "memory_learned":
        return { facts: Object.keys(disk).map((n) => ({ name: n, ...disk[n], version: versionOf(n) })), skipped: 0 };
      case "memory_write_fact": {
        const there = name in disk ? versionOf(name) : null;
        if (there !== (args.expected ?? null)) return { status: "conflict", disk: there };
        disk[name] = { by: args.by as string, at: args.at as string, about: args.about as string, text: args.text as string };
        return { status: "saved", version: versionOf(name) };
      }
      case "memory_remove_fact": {
        const there = name in disk ? versionOf(name) : null;
        if (there === null || there !== args.expected) return { status: "conflict", disk: there };
        const text = disk[name].text;
        delete disk[name];
        return { status: "removed", text };
      }
      case "memory_instructions":
        return instructions === null ? null : { text: instructions, version: insVersion() };
      case "memory_write_instructions": {
        const there = instructions === null ? null : insVersion();
        if (there !== (args.expected ?? null)) return { status: "conflict", disk: there };
        instructions = args.text as string;
        return { status: "saved", version: insVersion() };
      }
      default:
        return null;
    }
  });
});

afterEach(() => clearMocks());

const fact = (name: string, text: string) => {
  disk[name] = { by: "Hulk", at: "2026-12-01T00:00:00Z", about: "tooling", text };
  return { name, version: versionOf(name) };
};

async function fileMemory(items: MemoryItem[]): Promise<string> {
  const states = items.map((item) => ({ item, fingerprint: memoryItemFingerprint(item), status: "new" as const }));
  const input: SuggestionInput = { kind: "memory", title: "Tidy the memory", why: "Duplicates", evidence: [], draft: { kind: "memory", items: states }, source: "agent", by: "Loki", fingerprint: memoryFingerprint(states.map((s) => s.fingerprint)) };
  const outcome = await fileSuggestion("p1", input);
  if (!("filed" in outcome)) throw new Error("not filed");
  return outcome.filed.id;
}

/** The Undo of the last success toast. */
async function undoLast() {
  const options = vi.mocked(toast.success).mock.calls[vi.mocked(toast.success).mock.calls.length - 1]?.[1] as { action?: { onClick: () => void } } | undefined;
  options?.action?.onClick();
  await vi.waitFor(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("memory edits", () => {
  it("adds a fact by the suggesting agent, and its Undo removes it", async () => {
    const item: MemoryItem = { op: "add", text: "Use pnpm 10", about: "tooling" };
    const id = await fileMemory([item]);
    expect(await acceptMemoryItem("p1", id, memoryItemFingerprint(item))).toBe(true);
    const [name] = Object.keys(disk);
    expect(disk[name]).toMatchObject({ by: "Loki", text: "Use pnpm 10", about: "tooling" });
    await undoLast();
    await vi.waitFor(() => expect(disk).toEqual({}));
  });

  it("refuses to forget a fact corrected since it was suggested", async () => {
    const ref = fact("old", "Use pnpm 9");
    const item: MemoryItem = { op: "forget", fact: ref, why: "stale" };
    const id = await fileMemory([item]);
    fact("old", "Use pnpm 9 (corrected)");
    expect(await acceptMemoryItem("p1", id, memoryItemFingerprint(item))).toBe(false);
    expect(disk.old.text).toBe("Use pnpm 9 (corrected)");
    expect(suggestionsStore.getState().byProject.p1.items[0].draft).toMatchObject({ items: [{ status: "new" }] });
  });

  it("merges facts into one, and the Undo puts them back", async () => {
    const a = fact("a", "Run vitest with 4 workers");
    const b = fact("b", "vitest: rerun EBUSY files alone");
    const item: MemoryItem = { op: "merge", facts: [a, b], text: "Vitest: 4 workers; rerun EBUSY files alone", about: "tests" };
    const id = await fileMemory([item]);
    await acceptMemoryItem("p1", id, memoryItemFingerprint(item));
    expect(Object.values(disk).map((f) => f.text)).toEqual(["Vitest: 4 workers; rerun EBUSY files alone"]);
    await undoLast();
    await vi.waitFor(() => expect(Object.keys(disk).sort()).toEqual(["a", "b"]));
  });

  it("keeps the merged fact that already says it, and removes only the others", async () => {
    const a = fact("a", "Use pnpm 10");
    const b = fact("b", "use pnpm 10 for installs");
    const item: MemoryItem = { op: "merge", facts: [a, b], text: "Use pnpm 10", about: "tooling" };
    const id = await fileMemory([item]);
    await acceptMemoryItem("p1", id, memoryItemFingerprint(item));
    expect(Object.keys(disk)).toEqual(["a"]);
    await undoLast();
    await vi.waitFor(() => expect(Object.keys(disk).sort()).toEqual(["a", "b"]));
  });

  it("adds an instruction to the user's own, and the Undo takes it back", async () => {
    instructions = "Never push\n";
    const item: MemoryItem = { op: "instructions", text: "Ask before a migration" };
    const id = await fileMemory([item]);
    await acceptMemoryItem("p1", id, memoryItemFingerprint(item));
    expect(instructions).toBe("Never push\nAsk before a migration\n");
    await undoLast();
    await vi.waitFor(() => expect(instructions).toBe("Never push\n"));
  });

  it("accepts all the edits at once, with one Undo for all", async () => {
    const ref = fact("old", "Stale");
    const items: MemoryItem[] = [
      { op: "add", text: "New one", about: "x" },
      { op: "forget", fact: ref, why: "stale" },
    ];
    const id = await fileMemory(items);
    await acceptAllMemory("p1", id);
    expect(Object.values(disk).map((f) => f.text)).toEqual(["New one"]);
    expect(suggestionsStore.getState().byProject.p1.items).toEqual([]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    await undoLast();
    await vi.waitFor(() => expect(Object.values(disk).map((f) => f.text)).toEqual(["Stale"]));
  });
});

describe("whole suggestions", () => {
  it("makes a preset suggestion a preset proposal, shown in Agent presets", async () => {
    const outcome = await fileSuggestion("p1", {
      kind: "preset",
      title: "Save the review kit",
      why: "Spawned 3 times",
      evidence: [],
      draft: { kind: "preset", name: "Review kit", agent: "claude", skills: ["impeccable"], plugins: [], mcpServers: [], instructions: "" },
      source: "app",
      fingerprint: "preset:claude:x",
    });
    const id = "filed" in outcome ? outcome.filed.id : "";
    await acceptSuggestion("p1", id);
    const [proposal] = presetProposalsStore.getState().proposals;
    expect(proposal).toMatchObject({ projectId: "p1", kind: "create", presetName: "Review kit", change: { skills: ["impeccable"] } });
    expect(showProposal).toHaveBeenCalledWith("p1", proposal.id);
    expect(suggestionsStore.getState().byProject.p1.items).toEqual([]);
  });

  it("adds a fleet type, its roles on a preset with their kit, shows it, and its Undo takes it away and brings the suggestion back", async () => {
    await agentPresetsStore.getState().create("p1", { name: "Reviewer", skills: ["impeccable"] });
    const reviewer = agentPresetsStore.getState().byName("p1", "Reviewer")!;
    const outcome = await fileSuggestion("p1", {
      kind: "fleetType",
      title: "Make the audit team a fleet type",
      why: "Twice",
      evidence: [],
      draft: {
        kind: "fleetType",
        name: "Audit team",
        description: "",
        playbook: "",
        roles: [
          { name: "Review", description: "", skills: ["impeccable"], plugins: [], mcpServers: [], level: null, maxAtOnce: 2 },
          { name: "Write", description: "", skills: [], plugins: [], mcpServers: [], level: "moyen", maxAtOnce: null },
        ],
        phases: [{ title: "Review", goal: "", roles: ["Review"] }],
      },
      source: "app",
      fingerprint: "fleet:x",
    });
    const id = "filed" in outcome ? outcome.filed.id : "";
    await acceptSuggestion("p1", id);
    const type = fleetTypesStore.getState().byName("p1", "Audit team")!;
    expect(type.roles.map((r) => [r.name, r.presetId, r.maxAtOnce])).toEqual([
      ["Review", reviewer.id, 2],
      ["Write", null, null],
    ]);
    expect(showFleetType).toHaveBeenCalledWith("p1", type.id);
    await undoLast();
    await vi.waitFor(() => expect(fleetTypesStore.getState().byName("p1", "Audit team")).toBeUndefined());
    await vi.waitFor(() => expect(suggestionsStore.getState().byProject.p1.items.map((s) => s.id)).toEqual([id]));
  });

  it("installs a plugin only through the install path, and refuses an id it does not take", async () => {
    const bad = await fileSuggestion("p1", { kind: "plugin", title: "x", why: "y", evidence: [], draft: { kind: "plugin", plugin: "x; rm -rf /" }, source: "agent", fingerprint: pluginFingerprint("bad") });
    await acceptSuggestion("p1", "filed" in bad ? bad.filed.id : "");
    expect(installPresetPlugin).not.toHaveBeenCalled();
    const good = await fileSuggestion("p1", { kind: "plugin", title: "x", why: "y", evidence: [], draft: { kind: "plugin", plugin: "lint@tools" }, source: "agent", fingerprint: pluginFingerprint("lint@tools") });
    await acceptSuggestion("p1", "filed" in good ? good.filed.id : "");
    expect(installPresetPlugin).toHaveBeenCalledWith("lint@tools");
  });

  it("leaves a skill suggestion waiting until the skill is saved, then asks about the facts it holds", async () => {
    const a = fact("a", "One");
    const outcome = await fileSuggestion("p1", { kind: "skill", title: "x", why: "y", evidence: [], draft: { kind: "skill", name: "notes", description: "d", body: "b", facts: [a] }, source: "memory", fingerprint: "skill:memory:y" });
    const id = "filed" in outcome ? outcome.filed.id : "";
    await acceptSuggestion("p1", id);
    expect(openNewSkill).toHaveBeenCalledWith("p1", { name: "notes", description: "d", body: "b" }, expect.any(Function));
    // Cancel, Settings or the app closed: nothing was answered, and nothing is offered to be forgotten.
    expect(suggestionsStore.getState().byProject.p1.items).toMatchObject([{ id, status: "new" }]);
    expect(suggestionsStore.getState().byProject.p1.decided).toEqual([]);
    vi.mocked(openNewSkill).mock.lastCall?.[2]?.();
    await vi.waitFor(() => expect(suggestionsStore.getState().byProject.p1.items[0]).toMatchObject({ status: "accepted", followUp: "facts" }));
  });

  it("answers a skill suggestion once, however often it was opened and saved", async () => {
    const outcome = await fileSuggestion("p1", { kind: "skill", title: "x", why: "y", evidence: [], draft: { kind: "skill", name: "release", description: "", body: "Steps" }, source: "agent", fingerprint: "skill:release" });
    const id = "filed" in outcome ? outcome.filed.id : "";
    await acceptSuggestion("p1", id);
    await acceptSuggestion("p1", id);
    for (const call of vi.mocked(openNewSkill).mock.calls.slice(-2)) call[2]?.();
    await vi.waitFor(() => expect(suggestionsStore.getState().byProject.p1.items).toEqual([]));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(suggestionsStore.getState().byProject.p1.decided).toHaveLength(1);
  });

  it("dismisses, and the Undo brings it back", async () => {
    const outcome = await fileSuggestion("p1", { kind: "plugin", title: "x", why: "y", evidence: [], draft: { kind: "plugin", plugin: "a@b" }, source: "agent", fingerprint: pluginFingerprint("a@b") });
    const id = "filed" in outcome ? outcome.filed.id : "";
    await dismissSuggestion("p1", id);
    expect(suggestionsStore.getState().byProject.p1.items).toEqual([]);
    await undoLast();
    await vi.waitFor(() => expect(suggestionsStore.getState().byProject.p1.items.map((s) => s.id)).toEqual([id]));
  });

  it("forgets the facts a skill holds, but one corrected since", async () => {
    const a = fact("a", "One");
    const b = fact("b", "Two");
    const outcome = await fileSuggestion("p1", { kind: "skill", title: "x", why: "y", evidence: [], draft: { kind: "skill", name: "notes", description: "", body: "x", facts: [a, b] }, source: "memory", fingerprint: "skill:memory:x" });
    const id = "filed" in outcome ? outcome.filed.id : "";
    suggestionsStore.setState((s) => ({ byProject: { ...s.byProject, p1: { ...s.byProject.p1, items: s.byProject.p1.items.map((i) => ({ ...i, status: "accepted" as const, followUp: "facts" as const })) } } }));
    fact("b", "Two, corrected");
    await answerFollowUp("p1", id, true);
    expect(Object.keys(disk)).toEqual(["b"]);
    expect(suggestionsStore.getState().byProject.p1.items).toEqual([]);
  });
});
