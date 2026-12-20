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
