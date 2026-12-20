import { describe, expect, it } from "vitest";
import type { Project } from "@/ipc/db";
import type { NodeRecord } from "@/store/nodes";
import { waitingElsewhere, type ElsewhereInput } from "./waitingElsewhere";

const terminal = (workspaceId: string, name: string): NodeRecord => ({
  workspaceId,
  kind: "terminal",
  payload: { title: name, name, agent: "claude", cwd: "C:/code", shell: "default", command: "" },
});

const project = (id: string, name: string): Project => ({ id, name, path: `C:/${name}`, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }) as Project;

// p1 is open with its tabs w1 and w2; p2 (tab w3) and p3 (tab w4) were left for it, their agents still running.
const nodes: Record<string, NodeRecord> = {
  batman: terminal("w1", "Batman"),
  cyborg: terminal("w2", "Cyborg"),
  robin: terminal("w3", "Robin"),
  starfire: terminal("w4", "Starfire"),
  shazam: terminal("w3", "Shazam"),
};
const running = Object.fromEntries(Object.keys(nodes).map((id) => [id, { state: "running" }]));
const input = (over: Partial<ElsewhereInput> = {}): ElsewhereInput => ({
  nodes,
  statuses: running,
  activities: {
    batman: { activity: "waiting", since: 1 },
    cyborg: { activity: "waiting", since: 2 },
    robin: { activity: "waiting", since: 5, message: "Merge to main?" },
    starfire: { activity: "waiting", since: 3 },
    shazam: { activity: "working", since: 4 },
  },
  openProjectId: "p1",
  openWorkspaceIds: ["w1", "w2"],
  projectOf: { w1: "p1", w2: "p1", w3: "p2", w4: "p3" },
  projects: [project("p1", "dummyPlane"), project("p2", "mk-webapp"), project("p3", "example-project")],
  ...over,
});

const names = (list: { name: string }[]) => list.map((a) => a.name);

describe("waitingElsewhere", () => {
  it("lists the agents waiting in the other projects, longest first, with their project's name", () => {
    const agents = waitingElsewhere(input());
    expect(names(agents)).toEqual(["Starfire", "Robin"]);
    expect(agents.map((a) => [a.projectId, a.projectName])).toEqual([
      ["p3", "example-project"],
      ["p2", "mk-webapp"],
    ]);
    expect(agents[1].message).toBe("Merge to main?");
  });

  it("leaves out the open project's agents, its tabs still being read included", () => {
    // `load` empties the tabs first: the project just opened must not show its own agents as elsewhere.
    expect(names(waitingElsewhere(input({ openWorkspaceIds: [] })))).toEqual(["Starfire", "Robin"]);
  });

  it("lists every project's agents on the home screen", () => {
    expect(names(waitingElsewhere(input({ openProjectId: null, openWorkspaceIds: [] })))).toEqual(["Batman", "Cyborg", "Starfire", "Robin"]);
  });

  it("keeps an agent whose project is not known yet, without a name for it", () => {
    const agents = waitingElsewhere(input({ projectOf: { w1: "p1", w2: "p1", w3: "p2" } }));
    expect(agents.map((a) => [a.name, a.projectId, a.projectName])).toEqual([
      ["Starfire", null, null],
      ["Robin", "p2", "mk-webapp"],
    ]);
  });

  it("never lists an agent whose process does not run", () => {
    expect(names(waitingElsewhere(input({ statuses: { ...running, starfire: { state: "exited" } } })))).toEqual(["Robin"]);
  });
});
