/*
 * Cases ported from upstream v0.1.16, packages/shared/src/toolOutput.test.ts and packages/client-runtime/src/work-log/itemDetail.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { detailOf, failed } from "../toolResult";

const text = (value: unknown) => ({ type: "text", text: JSON.stringify(value) });

describe("calling a step a failure", () => {
  it("goes by a command's exit code, whatever its words say, and by its words only without one", () => {
    expect(failed({ exitCode: 1, output: "" })).toBe(true);
    expect(failed({ exitCode: 0, output: "No such file or directory" })).toBe(false);
    expect(failed({ output: `${"compiling module\n".repeat(4_000)}<exited with exit code 2>` })).toBe(true);
    expect(failed({ output: "bash: example: command not found" })).toBe(true);
    expect(failed({ output: "exit code: 0" })).toBe(false);
    expect(failed({ output: "Done" })).toBe(false);
  });

  it("believes a tool server's own error mark, wherever its answer puts it", () => {
    for (const marked of [{ isError: true }, { is_error: true }, { error: { message: "Refused" } }, { content: [text({ isError: true })] }]) {
      expect(failed(marked)).toBe(true);
    }
    for (const fine of [{ isError: false, content: [{ type: "text", text: "The error handler now passes." }] }, { error: null }, { structuredContent: { ok: true } }]) {
      expect(failed(fine)).toBe(false);
    }
  });

  it("keeps an outer failure when the answer inside reports success", () => {
    expect(failed({ isError: true, content: [text({ isError: false, ok: true })] })).toBe(true);
    expect(failed({ isError: true, content: "x".repeat(1_000_000) })).toBe(true);
  });
});

describe("what a step shows when opened", () => {
  const path = "src/main.ts";

  it("shows a command with what it printed", () => {
    expect(detailOf({ type: "command_execution", input: "ls src", output: "a.ts\nb.ts" })).toEqual({ kind: "command", command: "ls src", output: "a.ts\nb.ts" });
    expect(detailOf({ type: "command_execution", input: "true" })).toEqual({ kind: "command", command: "true", output: null });
  });

  it("shows a file that was read without the number in front of each line", () => {
    const read = { kind: "file", path, startLine: 21, lines: ["  const rows = [", "", "  ];"] };
    const numbered = "    21\t  const rows = [\n    22\t\n    23\t  ];";
    expect(detailOf({ type: "dynamic_tool", input: { file_path: path, offset: 21 }, output: numbered })).toEqual(read);
    const structured = { type: "text", file: { filePath: path, startLine: 21, numLines: 3, content: "  const rows = [\n\n  ];\n" } };
    expect(detailOf({ type: "dynamic_tool", input: { file_path: path }, output: structured })).toEqual(read);
  });

  it("puts a search's matches under their file", () => {
    const results = [
      { fileName: "src/one.ts", line: 2, preview: "  const needle = 1;" },
      { fileName: "src/two.ts", line: 7, column: 3, preview: "needle()" },
      { fileName: "src/one.ts", line: 9, preview: "return needle;" },
    ];
    expect(detailOf({ type: "file_search", output: results })).toEqual({
      kind: "matches",
      files: [
        {
          path: "src/one.ts",
          matches: [
            { line: 2, column: null, text: "  const needle = 1;" },
            { line: 9, column: null, text: "return needle;" },
          ],
        },
        { path: "src/two.ts", matches: [{ line: 7, column: 3, text: "needle()" }] },
      ],
    });
  });

  it("shows a tool server's JSON once, though it was sent twice", () => {
    const payload = { projects: [{ id: "project-1", title: "example-project" }], nextCursor: 20 };
    const output = { content: JSON.stringify(payload), _meta: { server: "example" }, structuredContent: payload };
    expect(detailOf({ type: "dynamic_tool", input: {}, output })).toEqual({ kind: "text", text: JSON.stringify(payload, null, 2) });
  });

  it("shows an empty file as empty, and has nothing to open for a step that sent nothing", () => {
    const output = { type: "text", file: { filePath: path, content: "", startLine: 1, numLines: 0, totalLines: 0 } };
    expect(detailOf({ type: "dynamic_tool", input: { file_path: path }, output })).toEqual({ kind: "file", path, startLine: null, lines: [] });
    expect(detailOf({ type: "dynamic_tool" })).toBeNull();
  });
});
