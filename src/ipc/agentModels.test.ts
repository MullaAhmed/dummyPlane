// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentModels } from "./agentModels";

describe("agentModels", () => {
  it("asks Rust for the CLI's own models in the terminal's folder and returns them as they come", async () => {
    const asked: unknown[] = [];
    const sol = { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", efforts: ["low", "high"], defaultEffort: "low" };
    mockIPC((cmd, args) => {
      if (cmd !== "agent_models") return undefined;
      asked.push(args);
      return [sol];
    });
    await expect(agentModels("codex", "C:/code")).resolves.toEqual([sol]);
    expect(asked).toEqual([{ agent: "codex", cwd: "C:/code" }]);
  });
});
