import { describe, expect, it } from "vitest";
import { checkKit } from "./check";
import { kitGuide, kitSyntax, KIT_SKILL, signatureOf, TAUGHT, TAUGHT_NAMES } from "./guide";
import { KIT_NAMES } from "./library";
import SKILL from "../skill/SKILL.md?raw";

/**
 * Card D2 of the OpenUI kit move: the guide an agent reads before its first
 * show_output, for the kit. About 1,500 words of design rules after a
 * compact syntax part, 3,000 at most in all; every example in it is a
 * program the check accepts (the good ones with no warning, the bad ones
 * with one).
 */

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const skill = SKILL.replace(/\r\n/g, "\n");

describe("the design rules", () => {
  it("are about 1,500 words, with the front matter that makes the file a skill", () => {
    expect(words(KIT_SKILL)).toBeGreaterThanOrEqual(1300);
    expect(words(KIT_SKILL)).toBeLessThanOrEqual(1700);
    expect(skill).toMatch(/^---\nname: dummyplane-output\ndescription: .+\n---\n/);
    expect(KIT_SKILL.startsWith("# Designing a dummyPlane output")).toBe(true);
  });

  it("hold fenced programs the check accepts: the good ones with no error and no warning, the bad ones with no error and a warning", () => {
    const fences = [...skill.matchAll(/```(openui|openui-bad)\n([\s\S]*?)```/g)].map((m) => ({ kind: m[1], text: m[2].trimEnd() }));
    expect(fences.filter((f) => f.kind === "openui")).toHaveLength(3);
    expect(fences.filter((f) => f.kind === "openui-bad")).toHaveLength(2);
    for (const fence of fences) {
      const check = checkKit(fence.text);
      expect(check.errors, fence.text.split("\n")[0]).toEqual([]);
      if (fence.kind === "openui") expect(check.warnings, fence.text.split("\n")[0]).toEqual([]);
      else expect(check.warnings.length, fence.text.split("\n")[0]).toBeGreaterThan(0);
    }
  });

  it("answer each bad example with an Instead, and not both with a Table", () => {
    const instead = [...skill.matchAll(/^Instead: (.+)$/gm)].map((m) => m[1]);
    expect(instead).toHaveLength(2);
    expect(instead.filter((line) => /`Table`/.test(line))).toHaveLength(1);
  });

  it("name in their job table only components of the kit", () => {
    const table = skill.slice(skill.indexOf("## Pick the component by the job"), skill.indexOf("## Words"));
    const names = [...table.matchAll(/`([A-Z][A-Za-z]+)(?:\(|`)/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) expect(KIT_NAMES, name).toContain(name);
    expect(table.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| The content") && !line.startsWith("|---")).length).toBeGreaterThanOrEqual(16);
  });

  it("say figures are strings in text and numbers or strings in MetricIndicatorInline, and the fold of a Table", () => {
    expect(KIT_SKILL).toContain('In `TextContent` a figure is a string.');
    expect(KIT_SKILL).toContain("`MetricIndicatorInline(412, \"tests\")`");
    expect(KIT_SKILL).toMatch(/folds past 10 rows, showing 8/);
  });
});

describe("the syntax", () => {
  it("is written from the library: each taught component's signature, in its own order", () => {
    expect(signatureOf("Tag")).toBe('Tag(text, variant?: "neutral"|"info"|"success"|"warning"|"danger", icon?: Icon, size?: "sm"|"md"|"lg")');
    expect(signatureOf("Table")).toBe("Table(columns: [Col])");
    expect(signatureOf("Callout")).toBe('Callout(variant: "info"|"success"|"warning"|"error"|"danger"|"neutral", title, description)');
    expect(signatureOf("Stack")).toMatch(/^Stack\(children: \[any\], direction\?: "row"\|"column", gap\?: "none"\|"xs"\|"s"\|"m"\|"l"\|"xl"\|"2xl"/);
    expect(signatureOf("Progress")).toBe('Progress(value: number, max?: number, label?, variant?: "neutral"|"info"|"success"|"warning"|"danger")');
    expect(signatureOf("MetricIndicatorInline")).toMatch(/^MetricIndicatorInline\(value: string\|number, subtext\?, trend\?: \{direction: "up"\|"down", value: number\}\)$/);
    expect(signatureOf("EntityList")).toBe('EntityList(rows: [{left, right, rightVariant: "text"|"number"}], size: "small"|"default")');
    expect(signatureOf("Button")).toMatch(/^Button\(label, action\?: ActionExpression, variant\?: "primary"\|"secondary"\|"tertiary"/);
    expect(() => signatureOf("Form")).toThrow(/not a component of the kit/);
  });

  it("teaches only components of the kit, each once, with a purpose of twelve words or fewer", () => {
    expect(new Set(TAUGHT_NAMES).size).toBe(TAUGHT_NAMES.length);
    for (const name of TAUGHT_NAMES) expect(KIT_NAMES, name).toContain(name);
    for (const group of TAUGHT) for (const [name, purpose] of group.components) expect(purpose.split(/\s+/).length, name).toBeLessThanOrEqual(12);
    expect(TAUGHT_NAMES.length).toBeGreaterThanOrEqual(30);
  });

  it("is 1,300 words or fewer, names the rest as available, and says the rules of the language", () => {
    const syntax = kitSyntax();
    expect(words(syntax)).toBeLessThanOrEqual(1300);
    expect(syntax).toMatch(/Also available, with the kit's own signatures: .*RadarChart/);
    expect(syntax).not.toMatch(/Also available[^\n]*\b(Table|Tag|Callout)\b/);
    expect(syntax).toContain("`null` skips an optional argument");
    expect(syntax).toContain("@ToAssistant(");
    expect(syntax).toContain("@OpenUrl(");
    expect(syntax).toContain("new: true");
  });
});

describe("the whole guide", () => {
  const guide = kitGuide();

  it("is 3,000 words or fewer", () => {
    expect(words(guide)).toBeLessThanOrEqual(3000);
    expect(words(guide)).toBeGreaterThan(2000);
  });

  it("says no size, no old component, no form, no variable and no streaming boilerplate", () => {
    for (const banned of ["560", "Badge(", "Stat(", "Breakdown(", "Hoisting", "Streaming", "$"]) expect(guide, banned).not.toContain(banned);
    expect(guide).not.toMatch(/\b(Form|Modal|Heading|KeyValue|collapsed|Row\()/);
    expect(guide).not.toMatch(/\bpixels? (wide|by)\b.*panel|panel of/);
  });

  it("is the syntax, then the rules", () => {
    expect(guide.indexOf("## Syntax")).toBeGreaterThan(-1);
    expect(guide.indexOf("## Syntax")).toBeLessThan(guide.indexOf("# Designing a dummyPlane output"));
    expect(guide.startsWith("You show results to the user in dummyPlane with show_output")).toBe(true);
  });
});
