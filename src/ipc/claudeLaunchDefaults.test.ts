// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { claudeLaunchDefaults } from "./claudeExtensions";

describe("what Claude's settings give a launch that names none", () => {
  afterEach(() => clearMocks());

  it("reads the model, the efforts and the output styles, and drops what is not text", async () => {
    mockIPC((cmd) =>
      cmd === "claude_launch_defaults"
        ? {
            model: " opus ",
            effort: "high",
            modelEfforts: { "claude-opus-5-5": "xhigh", "claude-haiku-5-5": 3, "claude-fable-5-2": " " },
            outputStyle: "Concise",
            outputStyles: [{ name: "Pirate Talk", description: "Answers like a pirate", source: "project" }, { name: "terse", source: "user" }, { name: " ", source: "user" }, "junk", { name: "odd", source: "plugin" }],
          }
        : undefined,
    );
    expect(await claudeLaunchDefaults("D:/work/api")).toEqual({
      model: "opus",
      effort: "high",
      modelEfforts: { "claude-opus-5-5": "xhigh" },
      outputStyle: "Concise",
      outputStyles: [
        { name: "Pirate Talk", description: "Answers like a pirate", source: "project" },
        { name: "terse", source: "user" },
        // A source this list does not know reads as the user's: it is only ever shown.
        { name: "odd", source: "user" },
      ],
    });
  });

  it("names nothing for an answer of another shape", async () => {
    mockIPC(() => "nope");
    expect(await claudeLaunchDefaults("D:/work/api")).toEqual({});
    mockIPC(() => ({ outputStyles: [], modelEfforts: {} }));
    expect(await claudeLaunchDefaults("D:/work/api")).toEqual({});
  });
});
