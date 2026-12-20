import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workspacesStore } from "@/store/workspaces";
import { personMayStart } from "./personStart";
import { answerStartsWith, type StartAnswer, type StartPlace } from "./startQuestion";

const asked: StartPlace[] = [];
let answer: (place: StartPlace) => StartAnswer;

beforeEach(() => {
  asked.length = 0;
  answer = () => "start";
  answerStartsWith((place) => {
    asked.push(place);
    return Promise.resolve(answer(place));
  });
  workspacesStore.setState({ projectId: "p1", activeId: "w1", workspaces: [{ id: "w1", projectId: "p1" }] as never });
});
afterEach(() => {
  answerStartsWith(null);
  vi.restoreAllMocks();
});

it("asks once for each program that loads a project's setup, in the folder it starts in", async () => {
  expect(await personMayStart("w1", ["claude", "shell", "codex", "claude", "custom"], "C:/example-project/pkg")).toBe(true);
  expect(asked).toEqual([
    { projectId: "p1", folder: "C:/example-project/pkg", program: "claude" },
    { projectId: "p1", folder: "C:/example-project/pkg", program: "codex" },
  ]);
});

it("starts nothing once the person gave up", async () => {
  answer = ({ program }) => (program === "claude" ? "cancelled" : "start");
  expect(await personMayStart("w1", ["claude", "codex"], "C:/example-project")).toBe(false);
  expect(asked).toHaveLength(1);
});

it("asks nothing for what loads no setup, nor outside a project", async () => {
  expect(await personMayStart("w1", ["shell", "ollama"], "C:/example-project")).toBe(true);
  workspacesStore.setState({ projectId: null, workspaces: [] });
  expect(await personMayStart("w2", ["claude"], "C:/example-project")).toBe(true);
  expect(asked).toEqual([]);
});
