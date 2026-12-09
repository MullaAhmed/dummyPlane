import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { PRESET_AGENTS } from "@/agentPresets/types";
import { FLEET_CAPABLE } from "@/fleet/capable";
import { MAPPED_CLIS } from "@/mission/router";
import { ATTACHES_PASTED_IMAGES } from "@/nodes/terminal/imagePaste";
import table from "./capabilities.json";
import {
  agentsWith,
  answersDialogs,
  canRunCommand,
  can,
  capabilityNames,
  cellOf,
  deleteWarned,
  fleetAgents,
  fleetBlocker,
  imageAgents,
  isAgentCli,
  isTeamAgent,
  limitOf,
  mappedAgents,
  paletteAgents,
  presetAgents,
  routedAgents,
  runsFleet,
  showsSteps,
  SOURCES,
  type Capability,
  type CellState,
} from "./capabilities";
import { DELETES_NOT_BLOCKED } from "./catalog";
import { takesCommands } from "./slashCommands";

const STATES: readonly CellState[] = ["built", "buildable", "probe", "limit", "na"];
const REPO = resolve(__dirname, "..", "..");

describe("the capability table: its shape", () => {
  it("has one entry per agent, in the launch menu's order", () => {
    expect(Object.keys(table.agents)).toEqual([...AGENT_IDS]);
  });

  it("has one cell per capability for every agent, each in a known state", () => {
    for (const agent of AGENT_IDS) {
      expect(Object.keys(table.agents[agent].cells), agent).toEqual(capabilityNames);
      for (const name of capabilityNames) expect(STATES, `${agent}.${name}`).toContain(cellOf(agent, name).state);
    }
  });

  it("says how a cell is done, or why it cannot be", () => {
    for (const agent of AGENT_IDS) {
      for (const name of capabilityNames) {
        const cell = cellOf(agent, name);
        const label = `${agent}.${name}`;
        if (cell.state === "limit") expect(cell.why, label).toBeTruthy();
        else if (cell.state !== "na") expect(cell.how, label).toBeTruthy();
      }
    }
  });

  it("names a source for every cell a person may read about (a Shell's limits need none)", () => {
    for (const agent of AGENT_IDS) {
      for (const name of capabilityNames) {
        const cell = cellOf(agent, name);
        if (cell.state === "na" || (cell.state === "limit" && table.agents[agent].kind === "bare")) continue;
        expect(cell.source, `${agent}.${name}`).toBeTruthy();
      }
    }
  });

  it("points every source at a vendor page of the table or at a file that exists", () => {
    for (const agent of AGENT_IDS) {
      for (const name of capabilityNames) {
        const { source } = cellOf(agent, name);
        if (!source) continue;
        const label = `${agent}.${name}: ${source}`;
        if (/^(S\d+|P1)$/.test(source)) expect(SOURCES[source], label).toBeTruthy();
        else expect(existsSync(resolve(REPO, source)) || existsSync(resolve(REPO, "src-tauri", source)), label).toBe(true);
      }
    }
  });

  it("marks only the cells a CLI does by itself as native, and never one that dummyPlane has to build", () => {
    const native = AGENT_IDS.flatMap((agent) => capabilityNames.filter((name) => cellOf(agent, name).native).map((name) => `${agent}.${name}`));
    expect(native).toEqual(["aider.deleteGuard", "aider.pushGuard"]);
  });
});

describe("the capability table: today's abilities, unchanged by it", () => {
  const ids = (list: Iterable<AgentId>) => [...list];

  it("runs a Fleet on Claude and Codex", () => {
    expect(fleetAgents()).toEqual(["claude", "codex"]);
    expect(ids(FLEET_CAPABLE)).toEqual(["claude", "codex"]);
  });

  it("keeps Gemini off Fleets while its read-only rail is built and unverified, and says which need stops it", () => {
    // Its rail is built (--admin-policy, AN-24 to run) but a Fleet's promise is that nothing is written: not until it is run.
    expect(can("gemini", "readOnly")).toBe(true);
    expect(cellOf("gemini", "readOnly").unverified).toBe(true);
    expect(runsFleet("gemini")).toBe(false);
    expect(fleetBlocker("gemini")).toMatchObject({ capability: "readOnly", cell: { state: "built", unverified: true } });
    // The run ones carry Fleets, and no other cell is marked: the mark is the rail's alone.
    for (const agent of AGENT_IDS) {
      for (const cell of capabilityNames) {
        if (cellOf(agent, cell).unverified) expect([agent, cell]).toEqual(["gemini", "readOnly"]);
      }
    }
  });

  it("makes a team agent of the same two, and of Gemini once its extension gives it tools (AN-23, unverified)", () => {
    expect(AGENT_IDS.filter(isTeamAgent)).toEqual(["claude", "codex", "gemini"]);
  });

  it("shows the step strip, outputs and boards where the tools reach", () => {
    // Gemini once the person has linked its extension (AN-23, unverified): the strip stays empty until its tools reach.
    expect(AGENT_IDS.filter(showsSteps)).toEqual(["claude", "codex", "gemini"]);
  });

  it("takes presets on the CLIs that take a part of one: Claude, Codex, Gemini and Grok Build", () => {
    expect(presetAgents()).toEqual(["claude", "codex", "gemini", "grok"]);
    expect(ids(PRESET_AGENTS)).toEqual(["claude", "codex", "gemini", "grok"]);
  });

  it("routes models on every team agent that takes one, and maps levels for the CLIs but Claude", () => {
    expect(routedAgents()).toEqual(["claude", "codex", "gemini"]);
    expect(mappedAgents()).toEqual(["codex", "gemini"]);
    expect(ids(MAPPED_CLIS)).toEqual(["codex", "gemini"]);
  });

  it("reads the questions of Claude, Codex, Gemini and Grok Build off the screen (the last two from their sources, unseen)", () => {
    expect(AGENT_IDS.filter(answersDialogs)).toEqual(["claude", "codex", "gemini", "grok"]);
    expect(agentsWith("dialogs")).toEqual(["claude", "codex", "gemini", "grok"]);
  });

  it("attaches the pasted images of Claude and Codex", () => {
    expect(imageAgents()).toEqual(["claude", "codex"]);
    expect(ids(ATTACHES_PASTED_IMAGES)).toEqual(["claude", "codex"]);
  });

  it("says outright that nothing stops the deletes of Gemini alone", () => {
    expect(deleteWarned()).toEqual(["gemini"]);
    expect(ids(DELETES_NOT_BLOCKED)).toEqual(["gemini"]);
  });

  it("lists every agent but Custom under Launch in the palette", () => {
    expect(paletteAgents()).toEqual(["claude", "codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider", "ollama", "shell"]);
  });

  it("takes slash commands on every agent CLI, never on a Shell or a Custom terminal", () => {
    expect(AGENT_IDS.filter(isAgentCli)).toEqual(["claude", "codex", "gemini", "qwen", "cursor", "grok", "opencode", "aider", "ollama"]);
    expect(AGENT_IDS.filter(takesCommands)).toEqual(AGENT_IDS.filter(isAgentCli));
  });

  it("types run_command where the CLI has its commands and dummyPlane reads its prompt: Claude, Codex and Gemini", () => {
    expect(AGENT_IDS.filter(canRunCommand)).toEqual(["claude", "codex", "gemini"]);
  });

  it("enforces a read-only rail only where the CLI does: a sandbox or a deny rule, never a prompt", () => {
    // Gemini's is built (a deny-all admin policy) and not yet run on Gemini: it counts here, and carries no Fleet (above).
    expect(agentsWith("readOnly")).toEqual(["claude", "codex", "gemini"]);
    expect(agentsWith("readOnly").filter((agent) => !cellOf(agent, "readOnly").unverified)).toEqual(["claude", "codex"]);
  });
});

describe("Grok Build's cells, settled from its open documentation (AN-31)", () => {
  const state = (cell: Capability) => cellOf("grok", cell).state;

  it("has no per-launch route for its tools, state hooks, role file or lists, and says which one it does have", () => {
    // What it can do is one-time and static, read from the terminal's environment: built by no card yet.
    for (const cell of ["tools", "activity", "waiting", "deleteGuard", "mirrors"] as const) expect(state(cell), cell).toBe("buildable");
    expect(cellOf("grok", "tools").how).toContain("${DUMMYPLANE_MCP_URL}");
    expect(cellOf("grok", "tools").how).toContain("GROK_CONFIG");
    expect(cellOf("grok", "activity").how).toContain("${DUMMYPLANE_HOOK_URL}");
    // The role and the preset's instructions are one line on its command line; the lists have no switch at all.
    expect(state("role")).toBe("buildable");
    expect(state("instructions")).toBe("buildable");
    expect(cellOf("grok", "role").how).toContain("one line");
    expect(state("extras")).toBe("limit");
    expect(limitOf("grok", "extras")).toMatch(/no per-launch switch/);
  });

  it("carries no Fleet: no tools, and a read-only rail that holds on Linux and macOS alone", () => {
    expect(runsFleet("grok")).toBe(false);
    expect(fleetBlocker("grok")?.capability).toBe("tools");
    expect(cellOf("grok", "readOnly").how).toContain("--sandbox read-only");
    expect(can("grok", "readOnly")).toBe(false);
    // Its usage is `grok usage <id>`, asked at a turn's end the hooks would tell.
    expect(cellOf("grok", "usage").how).toContain("grok usage");
    expect(can("grok", "usage")).toBe(false);
  });

  it("names a source for each, and each source is in the table", () => {
    for (const cell of ["tools", "role", "activity", "waiting", "readOnly", "extras", "instructions", "usage", "deleteGuard", "mirrors"] as const) {
      const source = cellOf("grok", cell).source;
      expect(source, cell).toMatch(/^S6[3-8]$/);
      expect(SOURCES[source!], cell).toContain("grok-build");
    }
  });
});

describe("the capability table: reading a cell", () => {
  it("gives the reason of a limit, and nothing for a cell that is not one", () => {
    expect(limitOf("aider", "tools")).toMatch(/no MCP/);
    expect(limitOf("claude", "tools")).toBeNull();
    expect(limitOf("opencode", "tools")).toBeNull();
  });

  it("counts a buildable or a probe cell as not there yet", () => {
    expect(can("opencode", "tools")).toBe(false);
    expect(can("grok", "tools")).toBe(false);
    expect(can("claude", "tools")).toBe(true);
  });
});
