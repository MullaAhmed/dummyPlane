import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proxyModelsStore } from "@/modelProxy/models";
import { modelSelection } from "@/engine/engine";
import type { TerminalPayload } from "@/nodes/types";
import { effortLevelsShown, effortTaken, engineEffort, fitEffort, takesEffort } from "./modelEfforts";

vi.mock("@excalidraw/excalidraw", () => ({}));

const PLAIN = ["low", "medium", "high"];
beforeEach(() => proxyModelsStore.setState({ list: { state: "ready", names: ["claude-opus-5-6", "gpt-6.1-sol", "all-levels", "no-thinking"], levels: { "gpt-6.1-sol": PLAIN, "all-levels": ["low", "medium", "high", "xhigh", "max"], "no-thinking": [] } } }));
afterEach(() => proxyModelsStore.setState({ list: { state: "unread" } }));

it("offers only the levels the proxy honours for another maker's model, a [1m] one too", () => {
  expect(effortLevelsShown(null, "gpt-6.1-sol")).toEqual(PLAIN);
  expect(effortLevelsShown(null, "gpt-6.1-sol[1m]")).toEqual(PLAIN);
  expect(effortLevelsShown(null, "all-levels", false)).toHaveLength(5);
  expect(effortLevelsShown(null, "claude-opus-5-6", false)).toHaveLength(5);
});

it("says and sends the level that will run, and none for a model that takes none", () => {
  expect(fitEffort("gpt-6.1-sol", "max")).toBe("high");
  expect(fitEffort("gpt-6.1-sol", "low")).toBe("low");
  expect(fitEffort("claude-opus-5-6", "max")).toBe("max");
  expect(takesEffort("no-thinking")).toBe(false);
  expect(modelSelection("gpt-6.1-sol", "i", "max").options).toEqual([{ id: "effort", value: "high" }]);
  expect(modelSelection("no-thinking", "i", "max")).not.toHaveProperty("options");
});

it("takes Claude Code's own level, high, for a model that is not Claude's", () => {
  expect(engineEffort("gpt-6.1-sol")).toBe("high");
  expect(engineEffort("claude-opus-5-6")).toBe("medium");
});

it("holds a terminal's level to the same", () => {
  const terminal = { agent: "claude", cwd: "C:/a", model: "gpt-6.1-sol", effort: "xhigh" } as unknown as TerminalPayload;
  expect(effortTaken(terminal)).toBe("high");
});
