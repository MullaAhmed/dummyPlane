import { expect, it } from "vitest";
import { inProject } from "./repository";

it("names a changed file as the project does, whose folder may be inside the repository", () => {
  expect(inProject("D:/work/api", "D:\\work\\api", "src/a.ts")).toBe("src/a.ts");
  expect(inProject("D:/work", "d:/work/api/", "api/src/a.ts")).toBe("src/a.ts");
  expect(inProject("D:/work", "D:/work/api", "apiary/a.ts")).toBeNull();
  expect(inProject("D:/work/api", "D:/other", "a.ts")).toBeNull();
  expect(inProject(null, "D:/work/api", "a.ts")).toBeNull();
});
