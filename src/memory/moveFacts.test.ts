// @vitest-environment happy-dom
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Fact } from "./ipc";
import { memoryStore } from "./memoryStore";
import { moveFacts } from "./moveFacts";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), info: vi.fn() }) }));

let writes: Record<string, unknown>[];
let refuse: Set<string>;

const fact = (name: string, about: string): Fact => ({ name, by: "Flash", at: "2026-12-11T10:00:00.000Z", about, text: `Text of ${name}.`, version: `v:${name}` });

beforeEach(() => {
  writes = [];
  refuse = new Set();
  mockIPC((command, raw) => {
    const args = raw as Record<string, unknown>;
    if (command !== "memory_write_fact") return undefined;
    writes.push(args);
    return refuse.has(args.name as string) ? { status: "conflict", disk: "v:other" } : { status: "saved", version: `w${writes.length}` };
  });
  memoryStore.setState({ view: "learned", revision: 0 });
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.info).mockClear();
});
afterEach(() => clearMocks());

describe("moving facts to another subject", () => {
  it("writes each fact under the subject, as filed, keeping who saved it, when and its text", async () => {
    expect(await moveFacts("p1", [fact("a", "tests"), fact("b", "Tests ")], " Testing")).toBe(2);
    expect(writes).toEqual([
      { projectId: "p1", name: "a", by: "Flash", at: "2026-12-11T10:00:00.000Z", about: "testing", text: "Text of a.", expected: "v:a" },
      { projectId: "p1", name: "b", by: "Flash", at: "2026-12-11T10:00:00.000Z", about: "testing", text: "Text of b.", expected: "v:b" },
    ]);
    expect(memoryStore.getState().revision).toBe(1);
  });

  it("leaves a fact already under it", async () => {
    expect(await moveFacts("p1", [fact("a", "testing"), fact("b", "tests")], "testing")).toBe(1);
    expect(writes.map((write) => write.name)).toEqual(["b"]);
  });

  it("says it once, with one Undo that puts each back from the version the move wrote", async () => {
    await moveFacts("p1", [fact("a", "tests"), fact("b", "Tests")], "testing");
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("2 facts moved to testing", expect.objectContaining({ description: undefined }));
    const { action } = vi.mocked(toast.success).mock.calls[0][1] as unknown as { action: { onClick: () => void } };
    writes = [];
    action.onClick();
    await vi.waitFor(() => expect(writes).toHaveLength(2));
    expect(writes.map((write) => [write.name, write.about, write.expected])).toEqual([
      ["a", "tests", "w1"],
      ["b", "Tests", "w2"],
    ]);
  });

  it("leaves a fact changed on the disk meanwhile as it is, and says how many", async () => {
    refuse.add("b");
    expect(await moveFacts("p1", [fact("a", "tests"), fact("b", "tests")], "testing")).toBe(1);
    expect(toast.success).toHaveBeenCalledWith("Fact moved to testing", expect.objectContaining({ description: "1 changed on disk, left as it was" }));
  });

  it("says only the conflicts when nothing moved", async () => {
    refuse.add("a");
    expect(await moveFacts("p1", [fact("a", "tests")], "testing")).toBe(0);
    expect(toast.info).toHaveBeenCalledWith("1 fact left as it was", { description: "Changed on disk meanwhile" });
  });
});
