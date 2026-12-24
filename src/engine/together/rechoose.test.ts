// @vitest-environment happy-dom
/** Starting without what is missing: a launched chat is moved to its new kit, through a stand-in for the old one. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { noteChoiceChange, startedChoiceDiffers } from "@/canvas/startedChoice";
import { toastError } from "@/lib/errorToast";
import { nodesStore, terminalOf, updateSession } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { chatStore } from "../chatStore";
import { EngineCallError } from "../connection";
import { chatKit, standIn } from "../engine";
import { engineLink } from "../link";
import { emptyChat } from "../reducer";
import { refusalIn, refusals, setRefusal } from "./choices";
import { applyChoices, startWithout, useChoicesState } from "./rechoose";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/lib/errorToast", () => ({ toastError: vi.fn() }));

vi.mock("@excalidraw/excalidraw", () => ({}));
const gone = vi.fn(() => Promise.resolve());
const call = vi.fn((_tag: string, _payload: { commandId?: string }) => Promise.resolve());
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

/** Where the chat's choices stand, as its panel reads it. */
function stands(): string | undefined {
  let state: string | undefined;
  const Reads = () => ((state = useChoicesState("ada")), null);
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Reads)));
  act(() => root.unmount());
  return state;
}

describe("a changed choice", () => {
  const off = { skillsOff: ["review"] };
  // What the engine says of a kit it has the settings of and not yet the instance.
  const notUp = () => new EngineCallError("No orchestration provider adapter is registered for dp-next.", null);
  const differs = () => startedChoiceDiffers("ada", terminalOf(nodesStore.getState().nodes.ada)?.extensions, undefined);

  beforeEach(() => {
    call.mockReset().mockResolvedValue(undefined);
    vi.mocked(toastError).mockClear();
    vi.mocked(standIn).mockResolvedValue(gone);
    Object.assign(engineLink, { connection: { call, closed: false } });
    chatStore.setState({ chats: { ada: { ...emptyChat, launched: true } } });
    terminalStatusStore.getState().set("ada", { state: "running" });
    updateSession("ada", { extensions: undefined, engine: { ...engine(), instance: "dp-old" } });
    vi.mocked(chatKit).mockResolvedValue("dp-next");
    noteChoiceChange("ada", undefined);
    updateSession("ada", { extensions: off });
  });

  it("waits for the engine to have the new kit, each try under an id of its own, and clears the panel's note", async () => {
    call.mockRejectedValueOnce(notUp()).mockRejectedValueOnce(notUp());
    expect(differs()).toBe(true);
    expect(await applyChoices("ada")).toBe(true);
    expect(call).toHaveBeenCalledTimes(3);
    expect(new Set(call.mock.calls.map(([, payload]) => payload.commandId)).size).toBe(3);
    expect(engine().instance).toBe("dp-next");
    expect(differs()).toBe(false);
    expect(stands()).toBe("done");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says on screen that it could not be done, and keeps the note", async () => {
    call.mockRejectedValue(new EngineCallError("The database is locked", null));
    expect(await applyChoices("ada")).toBe(false);
    expect(stands()).toBe("failed");
    expect(toastError).toHaveBeenCalledWith("The new choices of Ada were not applied", expect.objectContaining({ error: expect.any(EngineCallError) }));
    expect(differs()).toBe(true);
    expect(engine().instance).toBe("dp-old");
  });

  it("does not count as taken when a turn began while the kit was waited for", async () => {
    call.mockImplementationOnce(() => {
      chatStore.setState({ chats: { ada: { ...emptyChat, launched: true, runs: { r1: { id: "r1", status: "running" } } } as never } });
      return Promise.reject(notUp());
    });
    expect(await applyChoices("ada")).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
    expect(engine().instance).toBe("dp-old");
    expect(differs()).toBe(true);
  });

  it("keeps the note of a choice changed again while the last one was on its way", async () => {
    call.mockImplementationOnce(async () => updateSession("ada", { extensions: { skillsOff: ["review", "commit"] } }));
    expect(await applyChoices("ada")).toBe(true);
    expect(differs()).toBe(true);
    // Back to what it runs with now: nothing is pending any more.
    updateSession("ada", { extensions: off });
    expect(differs()).toBe(false);
  });
});
