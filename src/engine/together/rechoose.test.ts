// @vitest-environment happy-dom
/** Starting without what is missing: a launched chat is moved to its new kit, through a stand-in for the old one. */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { chatStore } from "../chatStore";
import { chatKit, standIn } from "../engine";
import { engineLink } from "../link";
import { emptyChat } from "../reducer";
import { refusalIn, refusals, setRefusal } from "./choices";
import { startWithout } from "./rechoose";

vi.mock("@excalidraw/excalidraw", () => ({}));
const gone = vi.fn(() => Promise.resolve());
const call = vi.fn(() => Promise.resolve());
vi.mock("../link", () => ({ engineLink: { connection: null as unknown, onChange: () => () => {}, want: () => {} } }));
vi.mock("../engine", () => ({ chatKit: vi.fn(() => Promise.resolve("dp-new")), standIn: vi.fn(), modelSelection: (model: string, instanceId: string) => ({ instanceId, model }) }));
vi.mock("./asks", () => ({ readThread: vi.fn(async () => (await import("../reducer")).emptyChat) }));

const engine = () => terminalOf(nodesStore.getState().nodes.ada)!.engine!;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t", model: "m", instance: "dp-old", launched: true } } });
});

describe("start without", () => {
  it("moves a launched chat to the kit without what is missing", async () => {
    vi.mocked(standIn).mockResolvedValue(gone);
    Object.assign(engineLink, { connection: { call } });
    chatStore.setState({ chats: { ada: { ...emptyChat, launched: true } } });
    setRefusal("ada", refusalIn('engine-choices: {"missing":[{"kind":"skill","name":"review"}],"why":null}'));
    expect(await startWithout("ada")).toBe(true);
    expect(vi.mocked(chatKit).mock.calls[0]?.[4]).toEqual({ skip: ["skill:review"] });
    expect(standIn).toHaveBeenCalledWith(expect.anything(), "dp-old", "dp-new");
    expect(call).toHaveBeenCalledWith("orchestration.dispatchCommand", expect.objectContaining({ type: "provider.switch", threadId: "t", modelSelection: { instanceId: "dp-new", model: "m" } }));
    expect(gone).toHaveBeenCalled();
    expect(engine()).toMatchObject({ instance: "dp-new", skip: ["skill:review"] });
    expect(refusals.getState().byNode.ada).toBeUndefined();
  });
});
