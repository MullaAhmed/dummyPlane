import { describe, expect, it } from "vitest";
import type { Fact } from "@/memory/ipc";
import {
  BATCH_GAP_MS,
  deduplicated,
  fleetSuggestion,
  groupedByLabel,
  joinBatch,
  memorySkillSuggestions,
  presetSuggestion,
  sharedWord,
  teamOf,
  withSpawnedKit,
  withTeam,
  type Batch,
  type SpawnNote,
} from "./detector";
import { memorySkillFingerprint, presetFingerprint } from "./fingerprint";
import type { KitTally, TeamTally } from "./types";

const kit = (skills: string[] = [], plugins: string[] = [], mcpServers: string[] = []) => ({ skills, plugins, mcpServers });

const note = (over: Partial<SpawnNote> = {}): SpawnNote => ({
  at: 1_000,
  parentId: "lead",
  parentName: "Thor",
  agent: "claude",
  kit: kit(["impeccable"], ["playwright@x"]),
  kind: null,
  level: null,
  title: "Review the login page",
  fromPreset: false,
  ...over,
});

describe("same kit three times", () => {
  it("counts a kit whatever the order of its names, and leaves empty kits and preset spawns out", () => {
    let kits: Record<string, KitTally> = {};
    kits = withSpawnedKit(kits, note());
    kits = withSpawnedKit(kits, note({ kit: kit(["impeccable"], ["playwright@x"]), title: "Review the header" }));
    kits = withSpawnedKit(kits, note({ kit: { skills: ["IMPECCABLE"], plugins: ["playwright@x"], mcpServers: [] } }));
    expect(Object.values(kits)).toHaveLength(1);
    expect(Object.values(kits)[0].count).toBe(3);
    expect(withSpawnedKit(kits, note({ kit: kit() }))).toBe(kits);
    expect(withSpawnedKit(kits, note({ fromPreset: true }))).toBe(kits);
  });

  it("suggests a preset at three spawns, named from the word the titles share", () => {
    const titles = ["Review the login page", "Review the header", "Review settings"];
    let kits: Record<string, KitTally> = {};
    for (const [i, title] of titles.entries()) kits = withSpawnedKit(kits, note({ title, at: 1_000 + i }));
    const tally = kits[presetFingerprint("claude", note().kit)];
    const found = presetSuggestion(tally, []);
    expect(found?.kind).toBe("preset");
    expect(found?.draft).toMatchObject({ kind: "preset", name: "Review setup", skills: ["impeccable"], plugins: ["playwright@x"] });
    expect(found?.fingerprint).toBe(presetFingerprint("claude", note().kit));
    expect(found?.source).toBe("app");
  });

  it("suggests nothing under three, nor a kit a preset of the same agent already has", () => {
    const one = withSpawnedKit({}, note());
    expect(presetSuggestion(Object.values(one)[0], [])).toBeNull();
    const three = Object.values([1, 2, 3].reduce((k) => withSpawnedKit(k, note()), {} as Record<string, KitTally>))[0];
    expect(presetSuggestion(three, [{ agent: "claude", ...kit(["impeccable"], ["playwright@x"]) }])).toBeNull();
    expect(presetSuggestion(three, [{ agent: "codex", ...kit(["impeccable"], ["playwright@x"]) }])).not.toBeNull();
  });

  it("finds the word most titles share", () => {
    expect(sharedWord(["Fix the login", "Fix the header", "Write docs"])).toBe("fix");
    expect(sharedWord(["One", "Two"])).toBeUndefined();
  });
});

describe("the same team twice", () => {
  const ids = () => {
    let n = 0;
    return () => `b${++n}`;
  };

  it("keeps a parent's spawns in one batch, and starts another after the gap", () => {
    const batches = new Map<string, Batch>();
    const id = ids();
    const first = joinBatch(batches, note({ at: 0 }), id);
    expect(joinBatch(batches, note({ at: BATCH_GAP_MS }), id).id).toBe(first.id);
    expect(joinBatch(batches, note({ at: 2 * BATCH_GAP_MS + 1 }), id).id).not.toBe(first.id);
  });

  it("is a team at three distinct roles, named by their kind when no title repeats, else by the first word of their title", () => {
    const batches = new Map<string, Batch>();
    joinBatch(batches, note({ kit: kit(["a"]), kind: "plan", title: "Plan the page" }));
    expect(teamOf(batches.get("lead")!)).toBeNull();
    joinBatch(batches, note({ kit: kit(["b"]), kind: "write", title: "x" }));
    const batch = joinBatch(batches, note({ kit: kit(["c"]), kind: "verify", title: "Test the page" }));
    const team = teamOf(batch)!;
    expect(team.workers).toBe(false);
    expect(team.roles.map((r) => r.name)).toEqual(["Planner", "Writer", "Verifier"]);
    const other = new Map<string, Batch>();
    for (const [i, title] of ["Audit colours", "Capture flows", "Report findings"].entries()) joinBatch(other, note({ kit: kit([`k${i}`]), title }));
    expect(teamOf(other.get("lead")!)!.roles.map((r) => r.name)).toEqual(["Audit", "Capture", "Report"]);
  });

  it("names two roles that read the same apart", () => {
    const batches = new Map<string, Batch>();
    joinBatch(batches, note({ kit: kit(["a"]), kind: "write", title: "Fix a" }));
    joinBatch(batches, note({ kit: kit(["b"]), kind: "write", title: "Fix b" }));
    const batch = joinBatch(batches, note({ kit: kit(["c"]), kind: "write", title: "Fix c" }));
    expect(teamOf(batch)!.roles.map((r) => r.name)).toEqual(["Writer", "Writer 2", "Writer 3"]);
  });

  it("is a team of workers at three sub-agents of one role", () => {
    const batches = new Map<string, Batch>();
    for (const title of ["Port module a", "Port module b", "Port module c"]) joinBatch(batches, note({ title, kind: "write" }));
    const team = teamOf(batches.get("lead")!)!;
    expect(team.workers).toBe(true);
    expect(team.roles).toHaveLength(1);
    expect(team.roles[0]).toMatchObject({ name: "Port", maxAtOnce: 3 });
  });

  it("counts a batch that grows once, for the team it ended as, and suggests a fleet type at two batches", () => {
    const batches = new Map<string, Batch>();
    const id = ids();
    let teams: Record<string, TeamTally> = {};
    const roles = [kit(["a"]), kit(["b"]), kit(["c"]), kit(["d"])];
    for (const [i, k] of roles.entries()) {
      const batch = joinBatch(batches, note({ kit: k, at: i, title: `Step${i} one` }), id);
      const team = teamOf(batch);
      if (team) teams = withTeam(teams, batch, team);
    }
    // Three roles, then four: one team counted, the four roles'.
    expect(Object.values(teams)).toHaveLength(1);
    expect(Object.values(teams)[0].roles).toHaveLength(4);
    const [fp] = Object.keys(teams);
    expect(fleetSuggestion(fp, teams[fp])).toBeNull();
    // The same four roles again, later.
    for (const [i, k] of roles.entries()) {
      const batch = joinBatch(batches, note({ kit: k, at: 10 * BATCH_GAP_MS + i, title: `Step${i} two` }), id);
      const team = teamOf(batch);
      if (team) teams = withTeam(teams, batch, team);
    }
    expect(teams[fp].batches).toHaveLength(2);
    const found = fleetSuggestion(fp, teams[fp])!;
    expect(found.kind).toBe("fleetType");
    expect(found.draft.kind === "fleetType" && found.draft.phases.map((p) => p.title)).toEqual(found.draft.kind === "fleetType" && found.draft.roles.map((r) => r.name));
  });

  it("gives a team of workers no phases and the largest batch as its cap", () => {
    const tally: TeamTally = { batches: ["a", "b"], roles: [{ name: "Port", description: "", ...kit(), level: null, maxAtOnce: 4 }], order: ["Port"], leads: ["Thor"], last: 0 };
    const found = fleetSuggestion("fleet:x:workers", tally)!;
    expect(found.draft.kind === "fleetType" && found.draft.phases).toEqual([]);
    expect(found.draft.kind === "fleetType" && found.draft.roles[0].maxAtOnce).toBe(4);
  });
});

describe("a subject with five facts", () => {
  const fact = (name: string, about: string, text: string, at = "2026-12-01T00:00:00Z"): Fact => ({ name, by: "Hulk", at, about, text, version: `v-${name}` });

  it("drops near-identical facts, keeping the first (the newest)", () => {
    const kept = deduplicated([fact("a", "t", "Run vitest with four workers"), fact("b", "t", "run vitest with four workers"), fact("c", "t", "Use pnpm 10")]);
    expect(kept.map((f) => f.name)).toEqual(["a", "c"]);
  });

  it("groups facts under a label two of them share, the rest unlabelled", () => {
    const groups = groupedByLabel([fact("a", "t", "Vitest: four workers"), fact("b", "t", "Vitest: rerun EBUSY alone"), fact("c", "t", "Tauri: never launch")]);
    expect(groups).toEqual([
      { label: "Vitest", lines: ["four workers", "rerun EBUSY alone"] },
      { label: "", lines: ["Tauri: never launch"] },
    ]);
  });

  it("suggests one skill per subject of five facts or more, general aside, from every fact", () => {
    const facts = [
      ...["one", "two", "three", "four", "five"].map((w) => fact(`t-${w}`, "tests", `Tests rule ${w} about something different ${w}`)),
      ...["one", "two", "three", "four"].map((w) => fact(`o-${w}`, "tooling", `Tooling ${w}`)),
      ...["one", "two", "three", "four", "five"].map((w) => fact(`g-${w}`, "", `General ${w}`)),
    ];
    const found = memorySkillSuggestions(facts);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "skill", source: "memory", fingerprint: memorySkillFingerprint("tests") });
    expect(found[0].evidence).toEqual(["t-one", "t-two", "t-three", "t-four", "t-five"]);
    const draft = found[0].draft;
    expect(draft.kind === "skill" && draft.facts).toEqual(facts.slice(0, 5).map((f) => ({ name: f.name, version: f.version })));
    expect(draft.kind === "skill" && draft.name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(draft.kind === "skill" && draft.body).toContain("- Tests rule one");
  });
});
