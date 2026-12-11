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
            outputStyles: [
              { name: "Pirate Talk", description: "Answers like a pirate", source: "project" },
              { name: "terse", source: "user" },
              { name: " ", source: "user" },
              "junk",
              { name: "odd", source: "elsewhere" },
              { name: "styleplug:Fancy Pants", source: "plugin", plugin: "styleplug@market", pluginOn: true },
              { name: "styleplug:Off", source: "plugin", plugin: "styleplug@market" },
              { name: "orphan:Style", source: "plugin" },
            ],
            answerStyles: [{ plugin: "caveman@caveman", name: "caveman", description: "Ultra-compressed communication mode", pluginOn: true }, { plugin: "i-have-adhd@i-have-adhd", name: "i-have-adhd", pluginOn: "yes" }, { name: "no plugin" }, 4],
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
        // A plugin's style keeps its plugin, and whether the settings turn it on; one without its plugin is dropped.
        { name: "styleplug:Fancy Pants", source: "plugin", plugin: "styleplug@market", pluginOn: true },
        { name: "styleplug:Off", source: "plugin", plugin: "styleplug@market", pluginOn: false },
      ],
      answerStyles: [
        { plugin: "caveman@caveman", name: "caveman", description: "Ultra-compressed communication mode", pluginOn: true },
        { plugin: "i-have-adhd@i-have-adhd", name: "i-have-adhd" },
      ],
    });
  });

  it("names nothing for an answer of another shape", async () => {
    mockIPC(() => "nope");
    expect(await claudeLaunchDefaults("D:/work/api")).toEqual({});
    mockIPC(() => ({ outputStyles: [], modelEfforts: {}, answerStyles: [] }));
    expect(await claudeLaunchDefaults("D:/work/api")).toEqual({});
  });
});
