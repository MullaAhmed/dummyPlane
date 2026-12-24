import { expect, it } from "vitest";
import { knownFrom } from "./known";

const row = { id: "t1", title: "Fix login", worktreePath: "C:\\code\\example-project.worktrees\\login", branch: "fix/login" };

it("tells every chat, the archived too, and says when they could not be read", () => {
  const known = knownFrom([row], [{ title: "Old one", worktreePath: null, branch: "main" }], ["auth"]);
  expect(known.chats?.map((chat) => [chat.title, chat.branch])).toEqual([
    ["Fix login", "fix/login"],
    ["Old one", "main"],
  ]);
  expect(known).toMatchObject({ missions: ["auth"], launching: false });
  expect(knownFrom(null, [], []).chats).toBeNull();
  expect(knownFrom([row], null, []).chats).toBeNull();
  expect(knownFrom([], [], "launching")).toEqual({ chats: [], missions: [], launching: true, open: [] });
});

it("gives each chat its engine project's folder, the archived too", () => {
  const roots = { p1: "C:/code/example-project.worktrees/login" };
  const known = knownFrom([{ ...row, worktreePath: null, projectId: "p1" }], [{ title: "Old", projectId: "p1" }, { title: "Elsewhere", projectId: "p2" }], [], [], roots);
  expect(known.chats?.map((chat) => chat.root)).toEqual([roots.p1, roots.p1, null]);
});
