import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyEdits } from "./edits.mjs";
import { linesOf, threadOfPath, withFullAutoRows } from "./fullAuto";

const at = (iso: string) => Date.parse(iso);

describe("Full auto's lines in the page's timeline", () => {
  const rows = [
    { kind: "message", id: "m1", createdAt: "2026-12-23T14:00:00.000Z" },
    { kind: "work", id: "w1", createdAt: "2026-12-23T14:01:00.000Z" },
    { kind: "work-toggle", id: "t1", createdAt: null },
    { kind: "message", id: "m2", createdAt: "2026-12-23T14:05:00.000Z" },
  ];

  it("stand after the row where the step happened, before the next one", () => {
    const lines = [{ id: "l1", at: at("2026-12-23T14:02:00.000Z"), text: "Full auto let this through: deleted D:/work/example-project-old, outside its folder" }];
    const out = withFullAutoRows(rows, lines);
    expect(out.map((row) => row.id)).toEqual(["m1", "w1", "t1", "l1", "m2"]);
    expect(out[3]).toMatchObject({ kind: "dp-full-auto", text: lines[0]!.text });
    // The same array back while nothing changed, and the same row objects.
    expect(withFullAutoRows(rows, lines)).toBe(out);
    expect(withFullAutoRows([...rows], lines)[3]).toBe(out[3]);
    // A line after everything stands last; none leaves the rows as they are.
    expect(withFullAutoRows(rows, [{ id: "l2", at: at("2026-12-23T15:00:00.000Z"), text: "x" }]).at(-1)).toMatchObject({ id: "l2" });
    expect(withFullAutoRows(rows, [])).toBe(rows);
  });

  it("take only well-formed lines, and the thread from the path", () => {
    expect(linesOf([{ id: "a", at: 1, text: "t" }, { id: 2, at: 1, text: "t" }, null, "x"])).toEqual([{ id: "a", at: 1, text: "t" }]);
    expect(linesOf("nope")).toEqual([]);
    expect(threadOfPath("/env-1/thread%201")).toBe("thread 1");
    expect(threadOfPath("/env-1")).toBeUndefined();
  });

  it("are laid in by a patch that still fits upstream's file, where its source is here", () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8"));
    const patch = manifest.patches["apps/web/src/components/chat/MessagesTimeline.tsx"];
    expect(patch.edits.filter(([, to]: [string, string]) => /FullAuto|full-auto/.test(to))).toHaveLength(2);
    const file = join(__dirname, "..", "vendor", "t3code", "apps", "web", "src", "components", "chat", "MessagesTimeline.tsx");
    if (!existsSync(file)) return;
    const applied = applyEdits(readFileSync(file, "utf8"), patch.edits);
    expect(applied.ok).toBe(true);
    expect(applied.code).toContain('"dp-full-auto"');
    expect(applied.code).toContain("__dpBridge");
  });
});
