import { describe, expect, it } from "vitest";
import { morningFigures, morningNext, morningReport, morningShown } from "./morning";
import { NEW_MISSION, type Member, type Mission } from "./mission";

const min = 60_000;
const member = (nodeId: string, name: string, extra: Partial<Member> = {}): Member => ({ nodeId, name, task: "Login", budgetMin: 20, linked: false, branch: `b-${name}`, worktree: "w", sentAt: 0, ...extra });
const night = (mission: Partial<Mission>): Mission => ({ ...NEW_MISSION, state: "terminee", overnight: true, budgetMin: 480, startedAt: 0, endedAt: 300 * min, ...mission });
const report = (status: "termine" | "bloque" | "echec", at = 30 * min) => ({ summary: `Résumé ${status}`, status, at });

describe("what the morning report gathers", () => {
  it("sorts the tasks: done, then failed or blocked, each with its agent, time and branch", () => {
    const result = morningReport(night({ members: [member("n1", "Batman", { report: report("termine"), merged: true }), member("n2", "Aquaman", { task: "API", report: report("echec", 25 * min) }), member("n3", "Cyborg", { task: "Docs", report: report("bloque") })] }), 400 * min);
    expect(result.done).toEqual([{ task: "Login", agent: "Batman", minutes: 30, budgetMin: 20, branch: "b-Batman", summary: "Résumé termine", merged: true, status: "termine" }]);
    expect(result.failed.map((r) => [r.task, r.status])).toEqual([["API", "echec"], ["Docs", "bloque"]]);
    expect(result.unfinished).toEqual([]);
  });

  it("counts every task an agent went through, abandoned ones too", () => {
    const past = [
      { task: "Login", status: "termine" as const, summary: "ok", merged: true, spentMin: 12.4, budgetMin: 20, branch: "b" },
      { task: "Vieux", status: "bloque" as const, summary: "coincé", merged: false, spentMin: 3, budgetMin: 20, branch: "b" },
    ];
    const result = morningReport(night({ members: [member("n1", "Batman", { task: "API", past, report: report("termine") })] }), 400 * min);
    expect(result.done.map((r) => [r.task, r.minutes])).toEqual([["Login", 12], ["API", 30]]);
    expect(result.failed.map((r) => r.task)).toEqual(["Vieux"]);
  });

  it("shows what was still running at the end, its time stopped there", () => {
    const result = morningReport(night({ members: [member("n1", "Batman")] }), 400 * min);
    expect(result.unfinished).toEqual([{ task: "Login", agent: "Batman", minutes: 300, budgetMin: 20, branch: "b-Batman", summary: "", merged: false }]);
  });

  it("leaves out a task handed to another agent: the next one tells it", () => {
    const result = morningReport(night({ members: [member("n1", "Batman", { handedTo: "Aquaman" }), member("n2", "Aquaman", { report: report("termine") })] }), 400 * min);
    expect(result.done.map((r) => r.agent)).toEqual(["Aquaman"]);
    expect(result.unfinished).toEqual([]);
  });

  it("does not list as running an agent the Manager took off its task: its task is queued again, or dropped and said once", () => {
    const members = [
      member("n1", "Batman", { task: "Login" }),
      member("n2", "Aquaman", { task: "API", abandoned: true }),
      member("n3", "Cyborg", { task: "Docs", abandoned: true }),
    ];
    const result = morningReport(night({ members, queue: [{ title: "Docs", brief: "b", budgetMin: 5 }] }), 400 * min);
    // Only Batman still ran; Cyborg's task is back in the queue (listed there, never twice); Aquaman's was dropped.
    expect(result.unfinished.map((r) => r.agent)).toEqual(["Batman"]);
    expect(result.waiting.map((t) => t.title)).toEqual(["Docs"]);
    expect(result.left).toEqual([{ task: "API", agent: "Aquaman", budgetMin: 20, branch: "b-Aquaman", summary: "", merged: false }]);
    // An abandoned agent that reported stays what it reported: a task of the night.
    expect(morningReport(night({ members: [member("n2", "Aquaman", { abandoned: true, report: report("bloque") })] }), 400 * min).failed.map((r) => r.agent)).toEqual(["Aquaman"]);
  });

  it("lists the tasks left in the queue", () => {
    expect(morningReport(night({ members: [], queue: [{ title: "API", brief: "b", budgetMin: 5 }] }), 0).waiting.map((t) => t.title)).toEqual(["API"]);
  });

  it("gathers what to check by hand: the agents', named, and the fleet's", () => {
    const past = [{ task: "Login", status: "termine" as const, summary: "ok", merged: true, spentMin: 1, budgetMin: 2, branch: "b", check: "Le bouton sur Windows 10" }];
    const result = morningReport(night({ handChecks: ["Relire la migration"], members: [member("n1", "Batman", { task: "API", past, report: { ...report("termine"), check: "La vue en anglais" } })] }), 400 * min);
    expect(result.check).toEqual(["Relire la migration", "Batman · Login : Le bouton sur Windows 10", "Batman · API : La vue en anglais"]);
  });

  it("gives the time spent against the time away, and the end when the mission ended", () => {
    expect(morningReport(night({ members: [] }), 900 * min)).toMatchObject({ elapsedMin: 300, awayMin: 480 });
    expect(morningReport(night({ state: "en_cours", endedAt: undefined, members: [] }), 500 * min).elapsedMin).toBe(500);
  });
});

describe("the night in figures", () => {
  it("counts each outcome once, a blocked report apart from a failed one, and leaves out what is none", () => {
    const members = [
      member("n1", "Batman", { report: report("termine"), merged: true }),
      member("n2", "Robin", { task: "Docs", report: report("termine") }),
      member("n3", "Aquaman", { task: "API", report: report("echec") }),
      member("n4", "Cyborg", { task: "Tests", report: report("bloque") }),
      member("n5", "Flash", { task: "Perf" }),
      member("n6", "Alfred", { task: "Old", abandoned: true }),
    ];
    const result = morningReport(night({ members, queue: [{ title: "Next", brief: "b", budgetMin: 5 }] }), 400 * min);
    expect(morningFigures(result)).toEqual({ done: 2, failed: 1, blocked: 1, unfinished: 1, left: 1, waiting: 1 });
    expect(morningFigures(morningReport(night({ members: [] }), 0))).toEqual({ done: 0, failed: 0, blocked: 0, unfinished: 0, left: 0, waiting: 0 });
  });
});

describe("the one next step", () => {
  const ended = morningReport(night({ members: [member("n1", "Batman", { report: report("termine") })] }), 400 * min);

  it("asks to stop a night whose time ran out and that is still open, to let it finish otherwise", () => {
    const open = night({ state: "en_cours", endedAt: undefined, members: [member("n1", "Batman")] });
    expect(morningNext(open, morningReport(open, 500 * min))).toEqual({ kind: "stop", running: 1 });
  });

  it("asks to land the work when the panel asks Land, else to clean up", () => {
    expect(morningNext(night({}), ended, "main")).toEqual({ kind: "land", target: "main" });
    expect(morningNext(night({}), ended)).toEqual({ kind: "clean" });
  });
});

describe("when it shows", () => {
  it("shows for a finished night, and for one whose time ran out with nobody to finish it", () => {
    expect(morningShown(night({ members: [] }), 0)).toBe(true);
    expect(morningShown(night({ state: "en_cours", endedAt: undefined, members: [] }), 480 * min)).toBe(true);
    expect(morningShown(night({ state: "en_cours", endedAt: undefined, members: [] }), 100 * min)).toBe(false);
  });

  it("never shows outside a night", () => {
    expect(morningShown({ ...night({ members: [] }), overnight: undefined }, 0)).toBe(false);
  });
});
