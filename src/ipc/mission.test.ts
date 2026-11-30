// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { missionAddAgent } from "./mission";

afterEach(() => clearMocks());

const asked = () => {
  const calls: [string, unknown][] = [];
  mockIPC((cmd, args) => {
    calls.push([cmd, args]);
    return { slug: "auth-thor", branch: "dummyplane/auth-thor", path: "C:/w/auth-thor" };
  });
  return calls;
};

it("sends the skills and subagents an agent's worktree takes, for an agent on a preset", async () => {
  const calls = asked();
  await missionAddAgent("C:/code/proj", "auth", "Thor", { skills: ["unslop"], agents: ["reviewer"] });
  expect(calls).toEqual([["mission_add_agent", { project: "C:/code/proj", mission: "auth", agent: "Thor", selection: { skills: ["unslop"], agents: ["reviewer"] } }]]);
});

it("sends no selection for an agent without a preset: its worktree takes all of the project's skills", async () => {
  const calls = asked();
  await missionAddAgent("C:/code/proj", "auth", "Thor");
  expect(calls).toEqual([["mission_add_agent", { project: "C:/code/proj", mission: "auth", agent: "Thor" }]]);
  expect(calls[0][1]).not.toHaveProperty("selection");
});
