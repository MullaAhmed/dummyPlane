/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/threadPullRequests.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { chatPulls } from "../code/pulls";

type Rec = Record<string, unknown>;
const snapshot = (extra: Rec = {}) => ({ state: "open", title: "Change", headBranch: "feature", baseBranch: "main", isDraft: false, updatedAt: "2026-01-01T00:00:00.000Z", syncedAt: "2026-01-01T00:00:00.000Z", ...extra });
const link = (number: number, extra: Rec = {}) => ({
  host: "github.com",
  repository: "example-org/example-project",
  number,
  url: `https://github.com/example-org/example-project/pull/${number}`,
  source: "manual",
  linkedAt: `2026-01-01T00:00:${String(number).padStart(2, "0")}.000Z`,
  snapshot: null,
  stack: null,
  ...extra,
});
const stack = (...layers: [number, string, string][]) => ({ kind: "native", id: "s1", number: 1, url: "https://github.com/example-org/example-project/stacks/1", base: "main", layers: layers.map(([number, headBranch, state]) => ({ number, headBranch, state })) });
const pulls = (...pullRequests: unknown[]) => chatPulls({ projectId: "project-1", pullRequests });
const numbers = (list: { ref: { number: number } }[]) => list.map((pull) => pull.ref.number);

describe("a chat's pull requests", () => {
  it("is about the one open pull request before any finished one", () => {
    const { current } = pulls(link(1, { snapshot: snapshot({ state: "merged" }) }), link(2, { snapshot: snapshot() }), link(3, { snapshot: snapshot({ state: "closed" }) }));
    expect(current).toMatchObject({ ref: { projectId: "project-1", host: "github.com", repository: "example-org/example-project", number: 2 }, state: "open" });
  });

  it("is about the top of the stack when several layers are open", () => {
    const layers = stack([10, "a", "open"], [11, "b", "open"]);
    const { current, list } = pulls(link(11, { snapshot: snapshot(), stack: layers }), link(10, { snapshot: snapshot(), stack: layers }));
    expect(current?.ref.number).toBe(11);
    expect(numbers(list)).toEqual([10, 11]);
  });

  it("stacks pull requests whose base is another's branch, bottom first", () => {
    const { list } = pulls(
      link(3, { snapshot: snapshot({ headBranch: "c", baseBranch: "b" }) }),
      link(1, { snapshot: snapshot({ headBranch: "a", baseBranch: "main" }) }),
      link(2, { snapshot: snapshot({ headBranch: "b", baseBranch: "a" }) }),
      link(9, { snapshot: snapshot({ headBranch: "solo", baseBranch: "main" }) }),
    );
    expect(list.map((pull) => [pull.ref.number, pull.depth, pull.stack])).toEqual([
      [1, 0, { kind: "derived", size: 3 }],
      [2, 1, null],
      [3, 2, null],
      [9, 0, null],
    ]);
  });

  it("takes the order of a stack the host knows", () => {
    const layers = stack([5, "a", "merged"], [6, "b", "open"]);
    const { list } = pulls(link(6, { snapshot: snapshot({ headBranch: "b" }), stack: layers }), link(5, { snapshot: snapshot({ state: "merged", headBranch: "a" }), stack: layers }), link(8, { linkedAt: "2025-01-01T00:00:00.000Z" }));
    expect(list.map((pull) => [pull.ref.number, pull.stack])).toEqual([
      [5, { kind: "native", size: 2 }],
      [6, null],
      [8, null],
    ]);
  });

  it.each(["open", "merged"])("points at the top of a %s stack however lately its bottom changed", (state) => {
    const bottom = link(2, { snapshot: snapshot({ state, headBranch: "base", updatedAt: "2026-02-01T00:00:00.000Z" }) });
    const top = link(1, { snapshot: snapshot({ state, headBranch: "top", baseBranch: "base" }) });
    const { current, badge } = pulls(bottom, top);
    expect(current?.ref.number).toBe(1);
    expect(badge).toEqual({ state, stack: 2, others: 1 });
  });

  it("says in one word where they all stand, and tells a stack from unrelated work", () => {
    const bottom = link(1, { snapshot: snapshot({ state: "merged", headBranch: "base" }) });
    const top = link(2, { snapshot: snapshot({ state: "closed", baseBranch: "base" }) });
    expect(pulls(bottom, top).badge).toEqual({ state: "closed", stack: 2, others: 1 });
    expect(pulls(bottom, top, link(3)).badge).toEqual({ state: "open", stack: null, others: 2 });
    expect(pulls(link(4, { snapshot: snapshot({ isDraft: true }) })).badge).toEqual({ state: "draft", stack: null, others: 0 });
    expect(pulls(link(3, { source: "stack-dismissed" }))).toEqual({ list: [], current: null, badge: null });
  });

  it("lists the open ones first, then the finished, the last touched on top, and hides an unlinked one", () => {
    const at = (state: string, headBranch: string, updatedAt: string, baseBranch = "main") => ({ snapshot: snapshot({ state, headBranch, updatedAt, baseBranch }) });
    const { list } = pulls(
      link(12, at("merged", "solo-merged", "2026-03-01T00:00:00.000Z")),
      link(13, at("closed", "solo-closed", "2026-02-01T00:00:00.000Z")),
      link(10, at("merged", "stack-a", "2026-01-01T00:00:00.000Z")),
      link(11, at("open", "stack-b", "2026-01-02T00:00:00.000Z", "stack-a")),
      link(14, { source: "stack-dismissed", ...at("open", "dismissed", "2026-04-01T00:00:00.000Z") }),
    );
    expect(numbers(list)).toEqual([10, 11, 12, 13]);
  });

  it("shows one not read from its host yet by its number alone", () => {
    expect(pulls(link(7)).list).toEqual([expect.objectContaining({ title: null, state: null, checks: null, branch: null })]);
  });

  it("adds the pull request of the chat's branch when no link names it", () => {
    const branchPullRequest = { projectId: "project-2", repository: "Example-Org/Example-Project", number: 42, url: "https://github.com/example-org/example-project/pull/42" };
    const both = chatPulls({ projectId: "project-1", pullRequests: [link(7)], branchPullRequest });
    expect(numbers(both.list).sort()).toEqual([42, 7]);
    expect(both.list.find((pull) => pull.ref.number === 42)?.ref).toEqual({ projectId: "project-2", host: "github.com", repository: "Example-Org/Example-Project", number: 42 });
    expect(chatPulls({ projectId: "project-1", pullRequests: [link(42, { snapshot: snapshot({ title: "Fix login" }) })], branchPullRequest }).list.map((pull) => pull.title)).toEqual(["Fix login"]);
    expect(chatPulls({ projectId: "project-1", pullRequests: [link(42, { source: "stack-dismissed" })], branchPullRequest }).list).toEqual([]);
  });

  it("is empty for a chat with none, or a record it cannot read", () => {
    for (const record of [undefined, {}, { pullRequests: [null, {}] }]) expect(chatPulls(record)).toEqual({ list: [], current: null, badge: null });
  });
});
