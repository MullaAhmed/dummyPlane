// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentPreset } from "@/agentPresets/types";
import { defaultAgentStore } from "@/agents/defaultAgent";
import { defaultLaunchOptions, launchAgent } from "@/agents/launchAgent";
import { addTerminal } from "@/agents/terminals";
import type { TerminalPayload } from "@/nodes/types";
import { workspacesStore } from "@/store/workspaces";
import { addChat } from "./placeChat";

/**
 * The ＋ menu has no Chat row because Claude's starts the same chat: in every case that row could be pressed in, the two
 * ways give one payload. The palette's Chat still goes the second way, so they must not drift apart.
 */
const given = vi.hoisted(() => ({ model: null as string | null, preset: undefined as AgentPreset | undefined, folder: "C:/api" }));

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/terminals", async (original) => ({ ...(await original<typeof import("@/agents/terminals")>()), addTerminal: vi.fn(async () => "n1") }));
vi.mock("@/agents/naming", () => ({ nameForNewAgent: async () => "Batman" }));
vi.mock("@/agents/personStart", () => ({ personMayStart: async () => true }));
vi.mock("./link", () => ({ warmEngine: () => undefined }));
vi.mock("@/accounts/store", async (original) => ({ ...(await original<typeof import("@/accounts/store")>()), loadAccounts: async () => undefined }));
vi.mock("@/ipc/claudeExtensions", async (original) => ({ ...(await original<typeof import("@/ipc/claudeExtensions")>()), claudeLaunchDefaults: async () => ({ model: given.model, effort: null }) }));
vi.mock("@/store/workspaceFolder", async (original) => ({ ...(await original<typeof import("@/store/workspaceFolder")>()), workspaceFolder: () => given.folder }));
vi.mock("@/agentPresets/launch", async (original) => ({
  ...(await original<typeof import("@/agentPresets/launch")>()),
  withDefaultPreset: async (payload: TerminalPayload) => (given.preset ? { ...payload, presetId: given.preset.id } : payload),
}));
vi.mock("@/agentPresets/store", async (original) => ({ ...(await original<typeof import("@/agentPresets/store")>()), findLoadedPreset: (id: string) => (given.preset?.id === id ? given.preset : undefined) }));

beforeEach(() => {
  workspacesStore.setState({ projectId: "p1", activeId: "w1" });
  given.model = null;
  given.preset = undefined;
  given.folder = "C:/api";
  defaultAgentStore.setState({ choice: "last", last: null });
});

/** What was placed, but its thread's id, each chat's own. */
const placed = () => {
  const payload = vi.mocked(addTerminal).mock.lastCall![1];
  return { ...payload, engine: { ...payload.engine, threadId: "" } };
};

const preset = (over: Partial<AgentPreset>) => ({ id: "careful", name: "Careful", ...over }) as AgentPreset;

it.each<[string, () => void, object]>([
  ["nothing set", () => undefined, { engine: { mode: "auto" } }],
  ["a model in the person's Claude settings", () => void (given.model = "opus"), { engine: { model: "opus" } }],
  ["a Default preset that asks first", () => void (given.preset = preset({ permission: "ask", model: "haiku", effort: "low" })), { presetId: "careful", engine: { mode: "asks", model: "haiku", effort: "low" } }],
  ["a folder of the workspace's own", () => void (given.folder = "C:/api.worktrees/login"), { cwd: "C:/api.worktrees/login" }],
  ["a Default agent that is not Claude", () => defaultAgentStore.setState({ choice: "codex", last: "codex" }), { agent: "claude" }],
])("Claude's row and Chat start the same chat: %s", async (_case, set, expected) => {
  set();
  await launchAgent("claude", defaultLaunchOptions(), { x: 0, y: 0 });
  const claude = placed();
  await addChat("w1", { x: 0, y: 0 });
  expect(claude).toEqual(placed());
  expect(claude).toMatchObject(expected);
});
