// @vitest-environment happy-dom
/**
 * What an agent may do unasked once a browser started it, or started it again: what the PC's own press would have given it,
 * and for what it opens, no more than it may itself (docs/design/one-setup.md, "What an agent opened by another may do").
 */
// First: its stand-ins must be there before what they stand in for is read.
import { row, startWorld, type World } from "./world.test.helper";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { agentsStore } from "@/agents/agentsStore";
import { defaultLaunchOptions, launchAgentOn } from "@/agents/launchAgent";
import { answerStartsWith } from "@/agents/startQuestion";
import { loadScene } from "@/canvas/sceneCache";
import { ceilingOf } from "@/engine/chatMode";
import { readEveryProject } from "@/engine/cardsAnywhere";
import { mostAcross, mostUnderChat } from "@/engine/together/spawnChat";
import type { Permission } from "@/ipc/pty";
import { NEW_MISSION } from "@/mission/mission";
import { releaseSpawnedPermission } from "@/mission/store";
import { buildSpawnSpec, type LaunchMode } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";

const relaunched = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/nodes/terminal/registry", async (original) => ({
  ...(await original<object>()),
  relaunchTerminal: (...args: unknown[]) => {
    relaunched.push(args);
    return Promise.resolve();
  },
}));

let world: World;
beforeEach(() => {
  relaunched.length = 0;
  agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "codex", available: true }] as never, shells: ["default"], loaded: true });
});
afterEach(() => {
  answerStartsWith(null);
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  world.end();
});

const payloadOf = (id: string): TerminalPayload => terminalOf(nodesStore.getState().nodes[id])!;
/** All of a payload that says what its agent may do. */
const rights = ({ agent, permission, underChat, presetId, engine }: TerminalPayload) => ({ agent, permission, underChat, presetId, mode: engine?.mode });

describe("an agent launched from a browser", () => {
  const KIT: AgentPreset = { id: "kit", name: "Kit", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" };
  const useDefault = (permission: Permission | null) => agentPresetsStore.setState({ byProject: { b: { presets: [{ ...KIT, permission }], defaultId: KIT.id, subagentDefaultId: null } }, status: { b: "ready" } });
  const launched = async (agent: "claude" | "codex") => {
    const acted = (await world.ask("launch", { canvasId: "b1", agent })) as { made?: string };
    expect(acted).toMatchObject({ state: "done" });
    return acted.made!;
  };

  it.each([
    ["claude", undefined],
    ["claude", null],
    ["claude", "ask"],
    ["claude", "edits"],
    ["claude", "work"],
    ["codex", undefined],
  ] as const)("on %s, the project's Default preset giving %s, has the rights of one the PC starts", async (agent, given) => {
    world = await startWorld();
    if (given !== undefined) useDefault(given);
    const id = await launched(agent);
    const onPc = await launchAgentOn("b1", agent, defaultLaunchOptions("b1"), { x: 5000, y: 5000 }, { alone: true });
    expect(rights(payloadOf(id))).toEqual(rights(payloadOf(onPc!)));
  });

  it("opens no helper of another tool that may do more than it", async () => {
    world = await startWorld();
    const claude = await launched("claude");
    expect(ceilingOf(claude)).toBe("auto");
    // A chat never gives full access, which is what `work` is on the other CLIs.
    expect(mostUnderChat(payloadOf(claude), ceilingOf(claude))).toBe("edits");
    const codex = payloadOf(await launched("codex"));
    expect(mostAcross(codex.agent, "gemini", mostUnderChat(codex, "auto") ?? codex.permission)).toBe("ask");
  });
});

describe("a helper started again from a browser", () => {
  const HELD = { agent: "codex", sessionId: "k", spawnedBy: "bea", underChat: true };
  const CHAT = { engine: { threadId: "t1", model: "m", mode: "edits", launched: true } };
  /** What Rust is asked to start it with. */
  const startedWith = () => {
    const [, payload, mode] = relaunched[0] as [string, TerminalPayload, LaunchMode];
    return buildSpawnSpec(payload, mode).launch;
  };

  it.each(["ask", "edits"] as const)("stays held to %s, as its opener left it", async (permission) => {
    world = await startWorld({ rows: [row("bea", "Bea", CHAT), row("kid", "Kid", { ...HELD, permission })] });
    expect(await world.ask("restart", { nodeId: "kid" })).toMatchObject({ state: "done" });
    expect(startedWith()).toMatchObject({ permission, underChat: true });
  });

  it("that is a chat keeps its mode: nothing is told to the engine of it", async () => {
    world = await startWorld({ rows: [row("bea", "Bea", { ...CHAT, spawnedBy: "cli" }), row("cli", "Cli", { sessionId: "s" })] });
    await world.ask("restart", { nodeId: "bea" });
    expect(payloadOf("bea").engine).toMatchObject(CHAT.engine);
    expect(world.sent.filter(({ type }) => String(type).includes("mode"))).toEqual([]);
  });

  // FINDING, not fixed: a mission's end takes its permission back from every sub-agent that has the same one, the held ones
  // included. With none, Codex gets no sandbox flag (`shell.rs`, a_chats_helper_on_codex_asks_whatever_the_users_config_says)
  // and runs as the person's own config says, full access perhaps. Turns red once it is fixed: then drop `.fails`.
  it.fails("stays held once the mission it was opened in has ended", async () => {
    const mission = { ...NEW_MISSION, state: "en_cours", permission: "edits" };
    const session = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/b", shell: "default", command: "", role: "orchestrator" };
    world = await startWorld({
      rows: [{ id: "chef", kind: "orchestrator", payloadJson: JSON.stringify({ name: "Night team", session, mission }) }, row("bea", "Bea", { ...CHAT, spawnedBy: "chef", permission: "edits" }), row("kid", "Kid", { ...HELD, permission: "edits" })],
    });
    await readEveryProject();
    await loadScene("b1");
    releaseSpawnedPermission("chef", "edits");
    expect(await world.ask("restart", { nodeId: "kid" })).toMatchObject({ state: "done" });
    expect(startedWith()?.underChat).toBe(true);
    expect(startedWith()?.permission).toBeDefined();
  });
});
