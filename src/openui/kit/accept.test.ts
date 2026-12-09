import { describe, expect, it } from "vitest";
import { acceptProgram, V1_WARNING } from "./accept";
import { hasKitMark, KIT_MARK } from "./check";

/** Card D1a of the OpenUI kit move: what is done with a program an agent wrote, with the kit live. */

describe("a program an agent wrote, checked as the kit's first", () => {
  it("accepts a program of the kit and stores it with the kit's mark, once", () => {
    const ui = 'root = Stack([Callout("success", "Passes", "All 412 tests pass"), Tag("Done", "success")])';
    const accepted = acceptProgram(ui, { title: "Test run" });
    expect(accepted).toEqual({ errors: [], warnings: [], notes: [], ui: `${ui}\n${KIT_MARK}` });
    expect(acceptProgram(accepted.ui).ui).toBe(accepted.ui);
  });

  it("keeps what is about how it reads apart, for the person: the kit's warnings, and none of an old program's one", () => {
    const wall = "word ".repeat(80);
    const wordy = acceptProgram(`root = Stack([TextContent("${wall}")])`);
    expect(wordy.notes).toEqual(wordy.warnings);
    expect(wordy.notes).toHaveLength(1);
    expect(acceptProgram('root = Stack([TextContent("short")])').notes).toEqual([]);
    const old = acceptProgram('root = Stack([Heading("Done"), Stat("Passed", 412)])');
    expect(old.warnings).toEqual([V1_WARNING]);
    expect(old.notes).toEqual([]);
  });

  it("carries the kit's warnings, the title included", () => {
    const accepted = acceptProgram('root = Stack([TextContent("Test run"), TextContent("x")])', { title: "Test run" });
    expect(accepted.errors).toEqual([]);
    expect(accepted.warnings.join(" ")).toMatch(/repeats the output's title/);
  });

  it("accepts an old program the kit refuses and the old library reads: as written, unmarked, with the warning", () => {
    const ui = 'root = Stack([Heading("Done"), Stat("Passed", 412, "+12"), Badge("Fail", "danger")])';
    const accepted = acceptProgram(ui);
    expect(accepted.errors).toEqual([]);
    expect(accepted.ui).toBe(ui);
    expect(hasKitMark(accepted.ui)).toBe(false);
    expect(accepted.warnings[0]).toBe(V1_WARNING);
  });

  it("says that and nothing else of an old program: its design warnings went with its renderers, and its repeated title is left out when it is shown", () => {
    const accepted = acceptProgram('root = Stack([Heading("Test run"), Text("x")])', { title: "Test run" });
    expect(accepted.errors).toEqual([]);
    expect(accepted.warnings).toEqual([V1_WARNING]);
  });

  it("refuses with the kit's errors a program neither library reads", () => {
    const accepted = acceptProgram('root = Stack([Foo("x"), Form("f", [], [])])');
    expect(accepted.errors.join(" ")).toMatch(/Unknown component "Foo"/);
    expect(accepted.errors.join(" ")).toMatch(/Form is not available in dummyPlane/);
    expect(accepted.ui).toBe('root = Stack([Foo("x"), Form("f", [], [])])');
  });

  it("takes a marked program for the kit's, whatever the old library would say", () => {
    const accepted = acceptProgram(`root = Stack([Heading("x")])\n${KIT_MARK}`);
    expect(accepted.errors.length).toBeGreaterThan(0);
    expect(accepted.warnings).not.toContain(V1_WARNING);
  });
});
