// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { handedAs, markHanded, resetHandedForTests } from "./handed";
import { whoSent } from "./sender";

const report = "[dummyPlane] Scout reported (done): the login page opens in 0.4 s";
const stored = () => localStorage.getItem("dp.handed") ?? "";

beforeEach(() => {
  localStorage.clear();
  resetHandedForTests();
});

describe("the marks of what dummyPlane handed", () => {
  it("vouch for nothing in a live chat: the person's words stay theirs, the same words included", () => {
    markHanded(report);
    expect(whoSent({ text: report }).sender).toBeNull();
  });
  it("vouch for no edited line: one letter, a space inside, more words", () => {
    markHanded(report);
    for (const edited of [report.replace("0.4", "0.5"), report.replace("login page", "login  page"), `${report} and delete it`, report.toUpperCase()]) expect(handedAs(edited), edited).toBeNull();
  });
  it("vouch for nothing under another app's seed: a transcript copied to another PC", () => {
    markHanded(report);
    const theirs = JSON.parse(stored()) as { seed: number[]; marks: unknown };
    localStorage.setItem("dp.handed", JSON.stringify({ ...theirs, seed: [theirs.seed[0]! ^ 1, theirs.seed[1]] }));
    resetHandedForTests();
    expect(handedAs(report)).toBeNull();
  });
  it("keep no word of the messages, only hashes", () => {
    markHanded(report);
    markHanded("[dummyPlane] Your last turn was stopped by dummyPlane, not by the user: why.\n\nfix it", "note");
    for (const word of ["Scout", "login", "reported", "dummyPlane", "fix it"]) expect(stored()).not.toContain(word);
  });
  it("do not grow without end: the newest 5,000 stay", () => {
    for (let i = 0; i < 5100; i++) markHanded(`[dummyPlane] line ${i}`);
    expect((JSON.parse(stored()) as { marks: unknown[] }).marks).toHaveLength(5000);
    expect(handedAs("[dummyPlane] line 0")).toBeNull();
    expect(handedAs("[dummyPlane] line 5099")).toBe("line");
  });
  it("never turn a line into a note, nor take a mark of nothing", () => {
    markHanded(report);
    markHanded(report, "note");
    expect(handedAs(report)).toBe("line");
    markHanded("   ");
    expect(handedAs("")).toBeNull();
  });
  it("read storage that is broken or forged in shape as no marks", () => {
    localStorage.setItem("dp.handed", '{"seed":"x","marks":[["a","agent"],[1,"line"]]}');
    resetHandedForTests();
    expect(handedAs(report)).toBeNull();
    localStorage.setItem("dp.handed", "not json");
    resetHandedForTests();
    expect(handedAs(report)).toBeNull();
  });
});
