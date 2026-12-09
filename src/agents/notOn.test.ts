import { describe, expect, it } from "vitest";
import { AGENT_IDS } from "@/ipc/pty";
import { can, cellOf } from "./capabilities";
import { notOn, NOT_ON_FEATURES } from "./notOn";

const names = (agent: Parameters<typeof notOn>[0]) => notOn(agent).map((row) => row.feature);

describe("what a CLI does not do, read from the table", () => {
  it("is nothing for Claude, which does it all, and for a bare terminal", () => {
    expect(notOn("claude")).toEqual([]);
    expect(notOn("shell")).toEqual([]);
    expect(notOn("custom")).toEqual([]);
  });

  it("lists a cell that is not built, in the fold's order, with no reason where it is only not built yet", () => {
    expect(notOn("codex")).toEqual([
      { feature: "remote", why: null },
      { feature: "presets", why: null },
      { feature: "deleteGuard", why: null },
    ]);
  });

  it("gives a limit the table's own reason", () => {
    expect(notOn("gemini").find((row) => row.feature === "effort")).toEqual({ feature: "effort", why: "set in Gemini's settings only" });
    expect(notOn("aider").find((row) => row.feature === "extras")?.why).toBe("Aider takes no skills, plugins or MCP servers");
    expect(notOn("ollama").find((row) => row.feature === "resume")?.why).toBe("ollama run keeps no conversation");
  });

  it("leaves out a cell that does not apply, and never lists one that is built", () => {
    // Ollama takes no permission (na); its model is built.
    expect(names("ollama")).not.toContain("permission");
    expect(names("ollama")).not.toContain("model");
    for (const agent of AGENT_IDS) {
      for (const { feature } of notOn(agent)) {
        if (feature === "presets") continue;
        expect(can(agent, feature), `${agent} ${feature}`).toBe(false);
        expect(cellOf(agent, feature).state, `${agent} ${feature}`).not.toBe("na");
      }
    }
  });

  it("looks only at the features a person would look for in the panel", () => {
    for (const agent of AGENT_IDS) for (const feature of names(agent)) expect(NOT_ON_FEATURES).toContain(feature);
  });
});
