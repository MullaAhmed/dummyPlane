/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/scheduledTaskWorktree.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { expect, it } from "vitest";
import { baseBranchFor } from "@/worktrees/baseBranch";

const ref = (name: string, isDefault = false) => ({ name, isDefault });

it("keeps a picked base branch, and otherwise takes the project's default one", () => {
  expect(baseBranchFor(" release ", [ref("master", true)])).toBe("release");
  // Only plain spaces are trimmed: a branch's name may hold any other kind.
  expect(baseBranchFor("feat\u00a0", [ref("main", true)])).toBe("feat\u00a0");
  expect(baseBranchFor("", [ref("feature"), ref("master", true)])).toBe("master");
  expect(baseBranchFor(" ", [ref("origin/develop", true)])).toBe("origin/develop");
  expect(baseBranchFor("", [ref("feature"), ref("origin/master")])).toBe("origin/master");
  expect(baseBranchFor("", [ref("feature")])).toBe("main");
});
