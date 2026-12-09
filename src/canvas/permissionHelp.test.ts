import { describe, expect, it } from "vitest";
import { can, isAgentCli } from "@/agents/capabilities";
import { AGENT_IDS } from "@/ipc/pty";
import { messages } from "@/i18n";
import { canvasMessages } from "./messages";
import { permissionHelpFor } from "./permissionHelp";

const t = messages(canvasMessages).selection;

describe("the line under a permission choice", () => {
  it("says git push is blocked on a CLI whose push guard is built, and on no other", () => {
    for (const agent of AGENT_IDS.filter(isAgentCli)) {
      const lines = permissionHelpFor(t, agent);
      for (const level of ["ask", "edits", "work"] as const) {
        expect(lines[level].endsWith(` · ${t.pushBlocked}`), `${agent} ${level}`).toBe(can(agent, "pushGuard"));
      }
    }
  });

  it("keeps Claude's three lines whole, and never claims a guard Codex or Gemini lacks", () => {
    expect(permissionHelpFor(t, "claude").work).toBe("Commands, the network and this PC's logged-in accounts are open to it · git push blocked");
    for (const agent of ["codex", "gemini"] as const) {
      expect(can(agent, "pushGuard"), agent).toBe(false);
      for (const line of Object.values(permissionHelpFor(t, agent))) expect(line, agent).not.toContain("git push");
    }
    // Grok Build's deny rules keep a push out: its line says so, as Claude's does.
    expect(can("grok", "pushGuard")).toBe(true);
    expect(permissionHelpFor(t, "grok").edits.endsWith("git push blocked")).toBe(true);
    expect(permissionHelpFor(t, "codex").edits).toBe("Edits and sandboxed commands in its folder go ahead; a commit asks, or fails");
  });
});
