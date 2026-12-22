import { expect, it } from "vitest";
import { folderKey, isKnownFolder } from "./clientRoots";

const folders = ["d:/projects/example-project", "d:/projects/example-project.worktrees/fix", "/home/me/example-project"];

it("knows a folder of its own and what is inside it, as the disk names it", () => {
  expect(isKnownFolder("D:\\Projects\\example-project", folders)).toBe(true);
  expect(isKnownFolder("\\\\?\\D:\\Projects\\example-project\\src\\a.ts", folders)).toBe(true);
  expect(isKnownFolder("D:/Projects/example-project.worktrees/fix/", folders)).toBe(true);
  expect(isKnownFolder("/home/me/example-project/a", folders)).toBe(true);
});

it("knows nothing beside or above them", () => {
  expect(isKnownFolder("D:/Projects/example-project-other", folders)).toBe(false);
  expect(isKnownFolder("D:/Projects", folders)).toBe(false);
  expect(isKnownFolder("C:/Users/me/.claude", folders)).toBe(false);
  // Case counts where the disk keeps it.
  expect(isKnownFolder("/home/me/Example-Project", folders)).toBe(false);
  expect(folderKey("C:\\")).toBe("c:");
});

it("never reads a path that steps out with .. as under the folder it starts in (N1)", () => {
  const known = [folderKey("C:/code/example-project")];
  for (const out of [
    "C:/code/example-project/../outside/new-by-dots",
    "C:\\code\\example-project\\..\\outside",
    "C:/code/example-project/./x/../../outside",
    "C:/code/example-project//x",
  ]) {
    expect(isKnownFolder(out, known), out).toBe(false);
  }
  expect(isKnownFolder("C:/code/example-project/new-project", known)).toBe(true);
});
