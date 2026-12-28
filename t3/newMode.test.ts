import { expect, it } from "vitest";
import { heldTo, newModeIn, optionsUpTo } from "./newMode";

const starts = { api: "auto", web: "asks", docs: "edits" };

it("starts a new chat in Auto, or in what its project's Default preset allows", () => {
  expect(newModeIn(starts, "api", true)).toBe("auto");
  expect(newModeIn(starts, "web", true)).toBe("approval-required");
  expect(newModeIn(starts, "docs", true)).toBe("auto-accept-edits");
});

it("asks first where the app said nothing, and in a paired browser whatever the app said", () => {
  for (const [said, project] of [[null, "api"], [starts, "other"], [starts, null], [starts, "constructor"], [{ api: "full-access" }, "api"]] as const) expect(newModeIn(said, project, true)).toBe("approval-required");
  expect(newModeIn(starts, "api", false)).toBe("approval-required");
});

it("runs what is picked, never past what the chat may start in, and never full access", () => {
  expect(heldTo(null, "auto")).toBe("auto");
  expect(heldTo("approval-required", "auto")).toBe("approval-required");
  expect(heldTo("auto", "auto-accept-edits")).toBe("auto-accept-edits");
  expect(heldTo("full-access", "approval-required")).toBe("approval-required");
});

it("greys what would not run, and says why", () => {
  const options = [{ mode: "approval-required" }, { mode: "auto-accept-edits" }, { mode: "auto" }];
  expect(optionsUpTo(options, "auto-accept-edits", "Its preset")).toEqual([{ mode: "approval-required" }, { mode: "auto-accept-edits" }, { mode: "auto", disabledReason: "Its preset" }]);
});
