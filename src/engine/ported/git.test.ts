/*
 * Cases ported from upstream v0.1.16, packages/shared/src/git.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { branchFor } from "@/worktrees/branchNames";

const none = { existing: [] };

describe("the branch of a new worktree", () => {
  it("makes a name git takes from typed words, and keeps a namespace they give", () => {
    expect(branchFor(' "FIX//Calendar recruitment filter" ', none)).toBe("fix/calendar-recruitment-filter");
    expect(branchFor("Réparer l'écran..lock", none)).toBe("reparer-lecran-lock");
    expect(branchFor("  -_./ ", none)).toBe("update");
  });

  it("numbers a name already taken, whatever its case", () => {
    expect(branchFor("fix/refine-toolbar", { existing: ["FIX/refine-toolbar", "fix/refine-toolbar-2"] })).toBe("fix/refine-toolbar-3");
  });

  it("moves aside from a branch that stands where a folder of the name would go, and the other way round", () => {
    expect(branchFor("fix/name", { existing: ["fix"] })).toBe("fix-2/name");
    expect(branchFor("fix", { existing: ["fix/name"] })).toBe("fix-2");
  });

  it("puts the project's prefix before the name, cleaned, and only once", () => {
    expect(branchFor("Add Search", { existing: [], prefix: " Team / Jules.lock/" })).toBe("Team/Jules-lock/add-search");
    expect(branchFor("team/add search", { existing: [], prefix: "team" })).toBe("team/add-search");
    expect(branchFor("Add Search", { existing: [], prefix: "  " })).toBe("add-search");
  });

  it("never names one a mission would take for its own", () => {
    expect(branchFor("dummyplane/search", none)).toBe("search");
    expect(branchFor("search", { existing: [], prefix: "dummyplane" })).toBe("search");
    expect(branchFor("dummyplane", none)).toBe("dummyplane-2");
  });
});
