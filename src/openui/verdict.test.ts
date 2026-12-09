import { describe, expect, it } from "vitest";
import { parseKit } from "./kit/check";
import { toKit } from "./legacy/toKit";
import { sameVerdict, verdictOf } from "./verdict";

const verdict = (program: string) => verdictOf(parseKit(program));

describe("the verdict of an output", () => {
  it("is what the first Callout of the root Stack says, in its title, with the tone of its variant", () => {
    expect(verdict('root = Stack([Callout("error", "3 tests fail", "The webhook, the receipt and the stock job."), TextContent("x")])')).toEqual({ tone: "danger", text: "3 tests fail" });
    expect(verdict('root = Stack([Callout("success", "All checks pass", "412 tests.")])')).toEqual({ tone: "success", text: "All checks pass" });
    expect(verdict('root = Stack([Callout("warning", "Slow", "x")])')?.tone).toBe("warning");
    expect(verdict('root = Stack([Callout("info", "FYI", "x")])')?.tone).toBe("info");
    expect(verdict('root = Stack([Callout("danger", "Down", "x")])')?.tone).toBe("danger");
    expect(verdict('root = Stack([Callout("neutral", "A note", "x")])')?.tone).toBe("neutral");
  });

  it("takes the description of a TextCallout that has no title, in plain words, and its variant (neutral without one)", () => {
    expect(verdict('root = Stack([TextCallout("danger", null, "**3 tests** fail: see `receipt.test.ts` and [the log](https://example.com/log).")])')).toEqual({
      tone: "danger",
      text: "3 tests fail: see receipt.test.ts and the log.",
    });
    expect(verdict('root = Stack([TextCallout(null, null, "Nothing to report")])')).toEqual({ tone: "neutral", text: "Nothing to report" });
    expect(verdict('root = Stack([TextCallout("success", "Done", "all of it")])')?.text).toBe("Done");
  });

  it("is the first one when there are several, wherever it sits among the root's children", () => {
    expect(verdict('root = Stack([TextContent("Run"), Callout("warning", "First", "a"), Callout("error", "Second", "b")])')).toEqual({ tone: "warning", text: "First" });
  });

  it("reads the root itself when it is a Callout", () => {
    expect(verdict('root = Callout("success", "Fine", "x")')).toEqual({ tone: "success", text: "Fine" });
  });

  it("is none for an output with no Callout of its own, one inside a Card, a root that is not a Stack, or one that says nothing", () => {
    expect(verdict('root = Stack([TextContent("hello")])')).toBeNull();
    expect(verdict('root = Stack([Card([Callout("error", "Inside", "x")])])')).toBeNull();
    expect(verdict('root = Card([Callout("error", "Inside", "x")])')).toBeNull();
    expect(verdict('root = Stack([TextCallout("danger", null, "")])')).toBeNull();
    expect(verdictOf(null)).toBeNull();
    expect(verdictOf(undefined)).toBeNull();
  });

  it("is kept to one line of 200 characters at most", () => {
    const long = "word ".repeat(80);
    const found = verdict(`root = Stack([Callout("info", "${long}\\n${long}", "x")])`)!;
    expect(found.text.length).toBeLessThanOrEqual(200);
    expect(found.text).not.toMatch(/\s{2}|\n/);
    expect(found.text.endsWith("…")).toBe(true);
  });

  it("is read from an old program shown translated: its Callout is the kit's", () => {
    // The old Callout is (tone, text, title?): with a title it is the kit's Callout, without one a TextCallout.
    expect(verdict(toKit('root = Stack([Callout("danger", "Three tests fail", "Failing"), Text("x")])'))).toEqual({ tone: "danger", text: "Failing" });
    expect(verdict(toKit('root = Stack([Callout("success", "All green")])'))).toEqual({ tone: "success", text: "All green" });
  });

  it("compares two by tone and words", () => {
    expect(sameVerdict({ tone: "danger", text: "x" }, { tone: "danger", text: "x" })).toBe(true);
    expect(sameVerdict({ tone: "danger", text: "x" }, { tone: "warning", text: "x" })).toBe(false);
    expect(sameVerdict(null, null)).toBe(true);
    expect(sameVerdict(null, { tone: "info", text: "x" })).toBe(false);
  });
});
