import { describe, expect, it } from "vitest";
import { GENERIC_SWITCHES, type FleetPhase, type FleetSwitches } from "@/fleetTypes/types";
import { budgetTargets, flowOf, readFlow, type MissionFlow } from "./flow";

/**
 * A typed mission's flow (docs/design/fleets.md, "The switches, as built"): what a type's phases and switches make of
 * it (`flowOf`), what a saved one reads back as (`readFlow`) and when its budgets are only targets (`budgetTargets`).
 */

const phase = (title: string, extra: Partial<FleetPhase> = {}): FleetPhase => ({ title, goal: "", gate: "", roles: [], ...extra });
const type = (phases: FleetPhase[], switches: Partial<FleetSwitches> = {}) => ({ phases, switches: { ...GENERIC_SWITCHES, ...switches } });

describe("the flow of a fleet type", () => {
  it("is none when the type has no phase and its budgets are enforced: nothing in it would change a thing", () => {
    expect(flowOf(type([]))).toBeUndefined();
    // Approval by phase means nothing without phases.
    expect(flowOf(type([], { planApproval: "phase" }))).toBeUndefined();
  });

  it("keeps the targets of a type without phases, approval whole, nothing opened or planned", () => {
    expect(flowOf(type([], { budgets: "targets" }))).toEqual({ phases: [], approval: "whole", targets: true, opened: [], planned: [] });
    expect(flowOf(type([], { budgets: "targets", planApproval: "phase" }))).toEqual({ phases: [], approval: "whole", targets: true, opened: [], planned: [] });
  });

  it("holds the phases in order, nothing opened or planned yet, and no targets key when budgets are enforced", () => {
    const flow = flowOf(type([phase("Explore"), phase("Build", { gate: "Build it?", roles: ["Dev"] })]));
    expect(flow).toEqual({
      phases: [
        { title: "Explore", gate: "", roles: [] },
        { title: "Build", gate: "Build it?", roles: ["Dev"] },
      ],
      approval: "whole",
      opened: [],
      planned: [],
    });
    expect(flow).not.toHaveProperty("targets");
  });

  it("is approval by phase only when the type asks and has phases", () => {
    expect(flowOf(type([phase("A")], { planApproval: "phase" }))?.approval).toBe("phase");
    expect(flowOf(type([phase("A")], { planApproval: "whole" }))?.approval).toBe("whole");
    expect(flowOf(type([phase("A")], { budgets: "targets", planApproval: "phase" }))).toMatchObject({ approval: "phase", targets: true });
  });

  it("trims the titles, the gates and the roles, and lets go a phase with no title and a role with no name", () => {
    const flow = flowOf(type([phase("  Explore ", { gate: "  Ready? ", roles: [" Dev ", "", "  "] }), phase("   "), phase("Ship")]));
    expect(flow?.phases).toEqual([
      { title: "Explore", gate: "Ready?", roles: ["Dev"] },
      { title: "Ship", gate: "", roles: [] },
    ]);
  });

  it("copies the roles: a type edited since never changes the flow", () => {
    const roles = ["Dev"];
    const flow = flowOf(type([phase("Build", { roles })]));
    roles.push("Auditor");
    expect(flow?.phases[0].roles).toEqual(["Dev"]);
  });

  it("is the same whether the type has only phases or only targets", () => {
    expect(flowOf(type([phase("A")]))).toMatchObject({ phases: [{ title: "A" }], approval: "whole" });
    expect(flowOf(type([], { budgets: "targets" }))?.phases).toEqual([]);
  });
});

describe("a saved flow", () => {
  const saved: MissionFlow = {
    phases: [
      { title: "Explore", gate: "", roles: [] },
      { title: "Build", gate: "Build it?", roles: ["Dev", "Auditor"] },
    ],
    approval: "phase",
    targets: true,
    opened: ["Explore"],
    planned: ["Explore", "Build"],
    asked: "Build",
    told: ["Build:gate"],
    passed: [
      { phase: "Build", by: "manager", answer: "Yes, go ahead" },
      { phase: "Explore", by: "user", answer: "" },
    ],
  };

  it("reads back what was saved, through JSON", () => {
    expect(readFlow(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    // And the flow of a type, nothing opened.
    const fresh = flowOf(type([phase("A", { gate: "Go?", roles: ["Dev"] }), phase("B")], { planApproval: "phase", budgets: "targets" }))!;
    expect(readFlow(JSON.parse(JSON.stringify(fresh)))).toEqual(fresh);
  });

  it("is none when nothing is saved, or what is saved is no object", () => {
    for (const raw of [undefined, null, "flow", 3, true, []]) expect(readFlow(raw)).toBeUndefined();
  });

  it("is none with no phase and no targets: nothing in it changes a thing", () => {
    expect(readFlow({})).toBeUndefined();
    expect(readFlow({ phases: [], approval: "whole" })).toBeUndefined();
    expect(readFlow({ phases: [{ title: "" }, { title: 3 }, "Explore", null], targets: false })).toBeUndefined();
    expect(readFlow({ phases: "Explore", opened: ["Explore"] })).toBeUndefined();
  });

  it("keeps the targets of a flow without phases, and forces approval whole there", () => {
    expect(readFlow({ phases: [], approval: "phase", targets: true })).toEqual({ phases: [], approval: "whole", targets: true, opened: [], planned: [] });
  });

  it("lets go the junk: a phase with no title, a gate or a role that is no text", () => {
    const flow = readFlow({
      phases: [{ title: " Explore ", gate: 3, roles: [" Dev ", 4, "", null] }, { gate: "no title" }, null, "Ship", { title: "Ship", gate: " Done? " }],
      approval: "whole",
    });
    expect(flow?.phases).toEqual([
      { title: "Explore", gate: "", roles: ["Dev"] },
      { title: "Ship", gate: "Done?", roles: [] },
    ]);
  });

  it("reads approval by phase only when it says so, and any other value as whole", () => {
    expect(readFlow({ phases: [{ title: "A" }], approval: "phase" })?.approval).toBe("phase");
    for (const approval of ["whole", "Phase", "", 1, undefined, null]) expect(readFlow({ phases: [{ title: "A" }], approval })?.approval).toBe("whole");
  });

  it("reads targets only when exactly true", () => {
    expect(readFlow({ phases: [{ title: "A" }], targets: true })?.targets).toBe(true);
    for (const targets of ["true", 1, false, undefined]) expect(readFlow({ phases: [{ title: "A" }], targets })).not.toHaveProperty("targets");
  });

  it("drops an opened phase that names no phase of the flow, and a title given twice", () => {
    const flow = readFlow({ phases: [{ title: "A" }, { title: "B" }], opened: ["A", "Ghost", "A", " B ", 7] });
    expect(flow?.opened).toEqual(["A", "B"]);
  });

  it("drops a planned phase that names no phase of the flow", () => {
    expect(readFlow({ phases: [{ title: "A" }, { title: "B" }], planned: ["Ghost", "B"] })?.planned).toEqual(["B"]);
    expect(readFlow({ phases: [{ title: "A" }], planned: "A" })?.planned).toEqual([]);
  });

  it("drops an asked phase that names no phase of the flow, and keeps one that does", () => {
    expect(readFlow({ phases: [{ title: "A" }, { title: "B" }], asked: "Ghost" })).not.toHaveProperty("asked");
    expect(readFlow({ phases: [{ title: "A" }, { title: "B" }], asked: "" })).not.toHaveProperty("asked");
    expect(readFlow({ phases: [{ title: "A" }, { title: "B" }], asked: " B " })?.asked).toBe("B");
  });

  it("keeps what was told as it was saved: nothing told is no key", () => {
    expect(readFlow({ phases: [{ title: "A" }], told: ["B:gate", "", 3, " B:open "] })?.told).toEqual(["B:gate", "B:open"]);
    expect(readFlow({ phases: [{ title: "A" }], told: [] })).not.toHaveProperty("told");
    expect(readFlow({ phases: [{ title: "A" }] })).not.toHaveProperty("told");
  });
});

describe("the gates a saved flow passed", () => {
  const phases = [{ title: "A" }, { title: "B" }, { title: "C" }];

  it("reads back who passed each gate and the answer, in order", () => {
    const passed = [
      { phase: "B", by: "user", answer: "Go" },
      { phase: "C", by: "manager", answer: "Yes, ship it" },
    ];
    expect(readFlow({ phases, passed })?.passed).toEqual(passed);
  });

  it("keeps a click with no answer: the answer is the empty text", () => {
    expect(readFlow({ phases, passed: [{ phase: "B", by: "user", answer: "" }, { phase: "C", by: "user" }] })?.passed).toEqual([
      { phase: "B", by: "user", answer: "" },
      { phase: "C", by: "user", answer: "" },
    ]);
  });

  it("trims the phase and the answer", () => {
    expect(readFlow({ phases, passed: [{ phase: " B ", by: "manager", answer: "  ok  " }] })?.passed).toEqual([{ phase: "B", by: "manager", answer: "ok" }]);
  });

  it("drops an entry whose phase is no phase of the flow, or whose passer is neither the user nor the Manager", () => {
    const flow = readFlow({
      phases,
      passed: [
        { phase: "Ghost", by: "user", answer: "x" },
        { phase: "", by: "user", answer: "x" },
        { phase: "B", by: "fleet", answer: "x" },
        { phase: "B", answer: "x" },
        { phase: "B", by: "User", answer: "x" },
        { phase: 3, by: "user", answer: "x" },
        "B",
        null,
        { phase: "C", by: "user", answer: 4 },
      ],
    });
    expect(flow?.passed).toEqual([{ phase: "C", by: "user", answer: "" }]);
  });

  it("is no key when nothing passed, or what is saved is no list", () => {
    expect(readFlow({ phases })).not.toHaveProperty("passed");
    expect(readFlow({ phases, passed: [] })).not.toHaveProperty("passed");
    expect(readFlow({ phases, passed: "B" })).not.toHaveProperty("passed");
    expect(readFlow({ phases, passed: [{ phase: "Ghost", by: "user", answer: "" }] })).not.toHaveProperty("passed");
  });
});

describe("when budgets are only targets", () => {
  const flow = (extra: Partial<MissionFlow> = {}): MissionFlow => ({ phases: [], approval: "whole", opened: [], planned: [], ...extra });

  it("is true overnight", () => {
    expect(budgetTargets({ overnight: true })).toBe(true);
    expect(budgetTargets({ overnight: true, flow: flow() })).toBe(true);
  });

  it("is true for a flow with targets, day or night", () => {
    expect(budgetTargets({ flow: flow({ targets: true }) })).toBe(true);
    expect(budgetTargets({ overnight: false, flow: flow({ targets: true }) })).toBe(true);
  });

  it("is false for neither: a plain day mission, a flow with phases whose budgets are enforced", () => {
    expect(budgetTargets({})).toBe(false);
    expect(budgetTargets({ overnight: false })).toBe(false);
    expect(budgetTargets({ flow: flow() })).toBe(false);
    expect(budgetTargets({ flow: flow({ phases: [{ title: "A", gate: "", roles: [] }] }) })).toBe(false);
  });
});
