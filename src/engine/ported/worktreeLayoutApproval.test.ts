/*
 * Cases ported from upstream v0.1.16, apps/web/src/worktreeLayoutApproval.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it, vi } from "vitest";
import { answerApproval, approvalState, ensureSetupApproved, watchApproval, type SetupCommand } from "@/worktrees/setupApproval";

const install = "pnpm install";
const build = "pnpm build";

function setup(...commands: SetupCommand[]) {
  const written = { commands };
  const approve = vi.fn(async (_commands: readonly string[]) => {});
  const ensure = () => ensureSetupApproved({ project: "example-project", read: async () => written.commands, approve });
  return { written, approve, ensure };
}
const untilAsked = () => vi.waitFor(() => expect(approvalState().open).toBe(true));
/** Answers the request on screen, as the dialog's buttons do. */
const answer = (approved: boolean) => answerApproval(approvalState().request!.id, approved);

describe("approving a project's setup commands", () => {
  it("shows the commands nobody approved, and records the texts shown once the person approves", async () => {
    const { approve, ensure } = setup({ command: install, approved: false }, { command: build, approved: false });
    const unwatch = watchApproval(() => {});
    const outcome = ensure();
    await untilAsked();
    expect(approvalState().request).toMatchObject({ project: "example-project", commands: [install, build] });
    expect(approve).not.toHaveBeenCalled();
    answer(true);
    await expect(outcome).resolves.toEqual({ status: "proceed" });
    expect(approve).toHaveBeenCalledExactlyOnceWith([install, build]);
    unwatch();
  });

  it("asks only about the command whose text is not approved", async () => {
    const { approve, ensure } = setup({ command: install, approved: true }, { command: build, approved: false });
    const unwatch = watchApproval(() => {});
    const outcome = ensure();
    await untilAsked();
    expect(approvalState().request!.commands).toEqual([build]);
    answer(true);
    await outcome;
    expect(approve).toHaveBeenCalledExactlyOnceWith([build]);
    unwatch();
  });

  it("records nothing when the person refuses, closes the dialog, or nothing can show the commands", async () => {
    const { approve, ensure } = setup({ command: install, approved: false });
    await expect(ensure()).resolves.toEqual({ status: "cancelled" });
    const unwatch = watchApproval(() => {});
    const refused = ensure();
    await untilAsked();
    answer(false);
    await expect(refused).resolves.toEqual({ status: "cancelled" });
    const closed = ensure();
    await untilAsked();
    unwatch();
    await expect(closed).resolves.toEqual({ status: "cancelled" });
    expect(approve).not.toHaveBeenCalled();
  });

  it("drops an answer to a request that another one replaced", async () => {
    const { written, approve, ensure } = setup({ command: install, approved: false });
    const unwatch = watchApproval(() => {});
    const first = ensure();
    await untilAsked();
    const shown = approvalState().request!;
    // The file changes and a second worktree asks while the first request is still on screen.
    written.commands = [{ command: "pnpm install --ignore-scripts", approved: false }];
    const second = ensure();
    await expect(first).resolves.toEqual({ status: "cancelled" });
    await vi.waitFor(() => expect(approvalState().request!.id).not.toBe(shown.id));
    answerApproval(shown.id, true);
    expect(approvalState().open).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    answer(false);
    await expect(second).resolves.toEqual({ status: "cancelled" });
    unwatch();
  });

  it("does not ask when every command is approved, or the project has none", async () => {
    await expect(setup({ command: install, approved: true }).ensure()).resolves.toEqual({ status: "proceed" });
    await expect(setup().ensure()).resolves.toEqual({ status: "proceed" });
    expect(approvalState().open).toBe(false);
  });

  it("stops with why when the commands cannot be read or the approval cannot be kept", async () => {
    const unread = await ensureSetupApproved({ project: "example-project", read: async () => Promise.reject("worktrees.json is not valid"), approve: async () => {} });
    expect(unread).toEqual({ status: "blocked", message: "worktrees.json is not valid" });
    const unwatch = watchApproval(() => {});
    const outcome = ensureSetupApproved({ project: "example-project", read: async () => [{ command: install, approved: false }], approve: async () => Promise.reject(new Error("disk full")) });
    await untilAsked();
    answer(true);
    await expect(outcome).resolves.toEqual({ status: "blocked", message: "disk full" });
    unwatch();
  });
});
