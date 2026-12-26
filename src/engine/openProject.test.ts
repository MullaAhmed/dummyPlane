import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Project } from "@/ipc/db";

const link = vi.hoisted(() => ({ connection: null as object | null, heard: new Set<() => void>() }));
vi.mock("./link", () => ({
  engineLink: {
    get connection() {
      return link.connection;
    },
    onChange: (cb: () => void) => (link.heard.add(cb), () => link.heard.delete(cb)),
  },
}));
const ensureProject = vi.hoisted(() => vi.fn((..._: unknown[]) => Promise.resolve("p")));
vi.mock("./engine", () => ({ ensureProject }));
const workplaceOf = vi.hoisted(() => vi.fn((cwd: string) => Promise.resolve({ project: cwd, worktree: null as unknown })));
vi.mock("./workplace", () => ({ workplaceOf }));

const { projectsStore } = await import("@/store/projects");
const { keepOpenProject } = await import("./openProject");

const project = (id: string, more: Partial<Project> = {}) => ({ id, name: id, path: `C:/code/${id}`, missing: false, ...more }) as Project;
const settled = () => new Promise((done) => setTimeout(done));
const connect = (connection: object | null) => {
  link.connection = connection;
  for (const cb of [...link.heard]) cb();
};
const folders = () => ensureProject.mock.calls.map((call) => call[1]);
let end = () => {};

beforeEach(() => {
  link.connection = {};
  projectsStore.setState({ projects: [project("one"), project("two"), project("gone", { missing: true })], activeId: "one" });
});
afterEach(() => {
  end();
  vi.clearAllMocks();
  projectsStore.setState({ projects: [], activeId: null });
});

it("makes the open project known, that one alone, and once", async () => {
  end = keepOpenProject();
  await settled();
  connect(link.connection);
  projectsStore.setState((s) => ({ projects: [...s.projects] }));
  await settled();
  expect(folders()).toEqual(["C:/code/one"]);
});

it("follows the project opened next, and an engine that came back", async () => {
  end = keepOpenProject();
  await settled();
  projectsStore.setState({ activeId: "two" });
  await settled();
  connect(null);
  connect({});
  await settled();
  expect(folders()).toEqual(["C:/code/one", "C:/code/two", "C:/code/two"]);
});

it("waits for the engine, and asks nothing on Home or for a folder that is gone", async () => {
  link.connection = null;
  end = keepOpenProject();
  await settled();
  expect(ensureProject).not.toHaveBeenCalled();
  projectsStore.setState({ activeId: null });
  connect({});
  projectsStore.setState({ activeId: "gone" });
  await settled();
  expect(ensureProject).not.toHaveBeenCalled();
});

it("names the main folder of a project that is a worktree, as its first chat does", async () => {
  workplaceOf.mockResolvedValueOnce({ project: "C:/code/main", worktree: {} });
  end = keepOpenProject();
  await settled();
  expect(folders()).toEqual(["C:/code/main"]);
});

it("asks again after a refusal, when something changes", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  ensureProject.mockRejectedValueOnce(new Error("refused"));
  end = keepOpenProject();
  await settled();
  connect(link.connection);
  await settled();
  expect(folders()).toEqual(["C:/code/one", "C:/code/one"]);
  warn.mockRestore();
});

it("stops with the page", async () => {
  keepOpenProject()();
  projectsStore.setState({ activeId: "two" });
  await settled();
  expect(ensureProject).not.toHaveBeenCalled();
});
