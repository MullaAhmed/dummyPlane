/*
 * Cases ported from upstream v0.1.16, packages/shared/src/projectSettings.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { emptySettings, patchProject, resolveSettings, type StoredWorktreeSettings } from "@/worktrees/projectSettings";

const app = "C:\\code\\example-project";
const other = "C:\\code\\other";

describe("worktree settings by project", () => {
  it("applies a project's own settings one by one, and says where each came from", () => {
    const stored = patchProject({ ...emptySettings, everywhere: { baseBranch: "develop", branchPrefix: "me" } }, app, { baseBranch: "release" });
    expect(resolveSettings(stored, app)).toEqual({
      settings: { baseBranch: "release", branchPrefix: "me" },
      sources: { baseBranch: "project", branchPrefix: "everywhere" },
    });
    expect(resolveSettings(stored, other).settings.baseBranch).toBe("develop");
  });

  it("walks the project, everywhere, the project's file, then the built-in value", () => {
    const file = { baseBranch: "from-file", branchPrefix: "team" };
    expect(resolveSettings(emptySettings, app, file).sources).toEqual({ baseBranch: "file", branchPrefix: "file" });
    expect(resolveSettings({ ...emptySettings, everywhere: { baseBranch: "develop" } }, app, file).settings).toEqual({ baseBranch: "develop", branchPrefix: "team" });
    expect(resolveSettings(emptySettings, app)).toEqual({
      settings: { baseBranch: "", branchPrefix: "" },
      sources: { baseBranch: "default", branchPrefix: "default" },
    });
  });

  it("knows a project however its folder is written", () => {
    const stored = patchProject(emptySettings, app, { baseBranch: "release" });
    expect(resolveSettings(stored, "c:/code/example-project/").settings.baseBranch).toBe("release");
  });

  it("replaces a project's settings, and drops them when empty or removed", () => {
    let stored: StoredWorktreeSettings = patchProject(patchProject(emptySettings, app, { baseBranch: "a", branchPrefix: "p" }), other, { baseBranch: "b" });
    stored = patchProject(stored, app, { branchPrefix: "q" });
    expect(resolveSettings(stored, app).settings).toEqual({ baseBranch: "", branchPrefix: "q" });
    expect(Object.keys(patchProject(stored, app, {}).projects)).toHaveLength(1);
    expect(Object.keys(patchProject(stored, app, null).projects)).toHaveLength(1);
    expect(resolveSettings(patchProject(stored, app, null), other).settings.baseBranch).toBe("b");
  });
});
