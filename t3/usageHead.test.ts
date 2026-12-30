// The head of Usage offers no choice of one: one environment or one provider is not named there.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const put: string = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/components/usage/UsagePage.tsx"].edits.map(([, to]: [string, string]) => to).join("\n");

it("draws the environments' choice and the providers' only where there is something to choose", () => {
  expect(put).toContain("const dpOneEnvironment = environments.length <= 1;");
  expect(put).toContain("const dpOneProvider = dpProviders.size <= 1 && hiddenProviders.size === 0;");
  expect(put).toMatch(/\{dpOneEnvironment \? null : \(\s*<WorkspaceBreadcrumbItem/);
  expect(put).toMatch(/\{dpOneProvider \? null : \(\s*<WorkspaceBreadcrumbItem current/);
});
