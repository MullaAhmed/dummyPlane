// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore, updateSession } from "@/store/nodes";
import { chatCommands, matching } from "./commandList";
import { loadsAlone } from "./engine";
import { engineLink } from "./link";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./link", () => ({ engineLink: { connection: null as unknown, onChange: () => () => {}, want: () => {} } }));
vi.mock("./engine", () => ({ DEFAULT_INSTANCE: "claudeAgent", ensureKit: vi.fn(() => Promise.resolve()), loadsAlone: vi.fn(() => false) }));
const skill = (id: string, source: string, enabled = true) => ({ id, name: id, source, enabled });
vi.mock("@/ipc/claudeExtensions", async (original) => ({
  ...(await original<object>()),
  claudeExtensions: () => Promise.resolve({ skills: [skill("review", "project"), skill("notes", "user"), skill("quiet", "user"), skill("dummyplane:audit", "app")], plugins: [], mcp: [], agents: [] }),
}));

const CWD = "C:/code";
const row = (name: string) => ({ name, description: `What ${name} does` });
/** As the engine answered for a folder (0.1.16), cut down: skills stand among the commands too. */
const answer = (instanceId: string) => ({
  providers: [
    {
      instanceId,
      skills: [{ ...row("notes"), path: "", enabled: true }],
      slashCommands: [row("compact"), row("notes")],
      workspaceSnapshots: [
        {
          cwd: CWD,
          skills: [{ ...row("review"), path: "", enabled: true }, { ...row("notes"), path: "", enabled: true }, { ...row("quiet"), path: "", enabled: true, userInvocable: false }],
          slashCommands: [row("compact"), row("review"), row("notes"), row("deploy"), row("clear"), row("model"), row("heapdump"), row("usage"), row("context")],
        },
      ],
    },
  ],
});
const call = vi.fn((_tag: string, { instanceId }: { instanceId: string }): Promise<unknown> => Promise.resolve(answer(instanceId)));
const names = async () => (await chatCommands("ada")).map(({ name }) => name);

beforeEach(async () => {
  mockIPC(() => undefined);
  call.mockClear();
  vi.mocked(loadsAlone).mockReturnValue(false);
  Object.assign(engineLink, { connection: { call } });
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: CWD, shell: "default", command: "", engine: { threadId: "t", model: "m", instance: "dp-kit", launched: true } } });
});

it("offers what the engine names for the chat's kit and folder, the everyday ones first, then its skills", async () => {
  expect(await names()).toEqual(["compact", "context", "resume", "usage", "notes", "review", "config", "deploy", "plugin", "skills"]);
  expect(call).toHaveBeenCalledWith("server.refreshProviders", { instanceId: "dp-kit", cwd: CWD, workspaceSnapshotsOnDemand: true });
  expect((await chatCommands("ada")).find(({ name }) => name === "review")).toEqual({ name: "review", description: "What review does", skill: true });
});

it("leaves out a skill its card switched off, which the engine still names", async () => {
  updateSession("ada", { extensions: { skillsOff: ["review"] } });
  expect(await names()).not.toContain("review");
});

it("adds dummyPlane's own skills for a chat with no kit yet", async () => {
  updateSession("ada", { engine: { threadId: "t", model: "m" } });
  const listed = await names();
  expect(call.mock.calls[0][1].instanceId).toBe("claudeAgent");
  expect(listed).toContain("dummyplane:audit");
  // The person cannot start this one: the engine says so.
  expect(listed).not.toContain("quiet");
});

it("offers nothing of a project whose setup its kit leaves out", async () => {
  vi.mocked(loadsAlone).mockReturnValue(true);
  expect(await names()).toEqual(["compact", "resume", "notes", "config", "plugin", "skills"]);
});

it("asks again while the engine has not taken a new kit up", async () => {
  call.mockResolvedValueOnce({ providers: [] });
  expect(await names()).toContain("compact");
  expect(call).toHaveBeenCalledTimes(2);
});

it("rejects when the engine cannot be asked", async () => {
  Object.assign(engineLink, { connection: null });
  await expect(chatCommands("ada")).rejects.toThrow();
});

it("matches the start of a name first, the shortest first, then what holds the letters", () => {
  const all = ["code-review", "review-all", "review", "compact"].map((name) => ({ name, skill: false }));
  expect(matching("REV", all).map(({ name }) => name)).toEqual(["review", "review-all", "code-review"]);
  expect(matching("", all)).toHaveLength(4);
});
