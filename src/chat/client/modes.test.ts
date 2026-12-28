// @vitest-environment happy-dom
/** The page's permission picker is the card's: the same change, by the same code, and it shows what holds. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { engineHoldChat } from "@/ipc/engine";
import type { ChatMode } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState } from "@/engine/reducer";
import { shellStore } from "@/engine/roster";
import { emptyShell } from "@/engine/shell";
import { nextChatModeOf } from "@/engine/chatMode";
import { threadCommand } from "@/engine/threadCommand";
import { readThread } from "@/engine/together/asks";
import { modesShown } from "../useChatShown";
import { agentsMessage, wordsMessage } from "./bridge";
import { onModes, pickMode } from "./modes";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));
vi.mock("@/engine/together/asks", async (original) => ({ ...(await original<object>()), readThread: vi.fn() }));
vi.mock("@/ipc/engine", async (original) => ({ ...(await original<object>()), engineHoldChat: vi.fn(() => Promise.resolve()) }));
vi.mock("@/engine/cardsAnywhere", async (original) => ({ ...(await original<object>()), readCardsOf: vi.fn(() => Promise.resolve()) }));

const threadSays = (runtimeMode: string, interactionMode = "default") => shellStore.setState({ shell: { ...emptyShell, records: { "t-ada": { runtimeMode, interactionMode } } } as never });
const card = (next?: ChatMode) =>
  nodesStore.setState({ nodes: { ada: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-ada", model: "m", launched: true, ...(next ? { next } : {}) } } } as NodeRecord } });
const run = (status: string) =>
  chatStore.setState({ links: { ada: { state: "ready" } } as never, chats: { ada: { ...emptyChat, launched: true, runs: { r: { id: "r", ordinal: 1, status, begun: true } } } as unknown as ChatState } });
const told = () => (agentsMessage().agents[0] as { mode?: unknown }).mode;
const pick = (mode: unknown, paired = false) => pickMode({ threadId: "t-ada", mode, ask: 7 }, paired);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(engineHoldChat).mockResolvedValue(undefined as never);
  vi.mocked(readThread).mockImplementation(async () => chatStore.getState().chats.ada ?? emptyChat);
  workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
  threadSays("auto");
  card();
  run("running");
});

describe("a mode picked on the page while the chat works", () => {
  it("holds the chat at once when stricter, and the card and the page both say so", async () => {
    expect(await pick("asks")).toEqual({ dp: "modeAnswer", ask: 7, why: null });
    expect(engineHoldChat).toHaveBeenLastCalledWith("t-ada", "asks");
    expect(threadCommand).not.toHaveBeenCalled();
    expect(modesShown("auto", nextChatModeOf("ada"))).toMatchObject({ mode: "asks" });
    expect(told()).toMatchObject({ now: "asks" });
    expect(told()).not.toHaveProperty("next");
  });

  it("waits for the next turn when looser, and is told as such", async () => {
    threadSays("approval-required");
    await pick("auto");
    expect(engineHoldChat).toHaveBeenLastCalledWith("t-ada", null);
    expect(threadCommand).not.toHaveBeenCalled();
    expect(told()).toEqual({ now: "asks", next: "auto", later: ["edits", "auto"] });
  });

  it("is told when it fails, and what is shown goes back to what holds", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(engineHoldChat).mockRejectedValue(new Error("no guard"));
    expect((await pick("asks"))?.why).toContain("no guard");
    expect(nextChatModeOf("ada")).toBeUndefined();
    expect(told()).toMatchObject({ now: "auto" });
  });

  it("keeps the stricter one held before when the next change fails", async () => {
    await pick("asks");
    vi.mocked(engineHoldChat).mockRejectedValue(new Error("no guard"));
    await pick("auto");
    expect(nextChatModeOf("ada")).toBe("asks");
  });
});

describe("what the page is told", () => {
  it("is the mode picked elsewhere, Plan only too", () => {
    threadSays("approval-required", "plan");
    expect(told()).toMatchObject({ now: "plan" });
  });

  it("names nothing it does not know, and a next mode nobody holds yet is no mode in force", () => {
    shellStore.setState({ shell: emptyShell });
    expect(told()).toBeUndefined();
  });

  it("has the card's words", () => {
    expect((wordsMessage() as { modes?: { names: unknown; then: string } }).modes).toMatchObject({ names: { asks: "Ask first", plan: "Plan only" }, then: "{now}, then {next} from its next turn" });
  });

  it("is told again when the engine says another mode, and not for the rest of a record", () => {
    const heard = vi.fn();
    const off = onModes(heard);
    threadSays("auto");
    expect(heard).not.toHaveBeenCalled();
    threadSays("approval-required");
    expect(heard).toHaveBeenCalledTimes(1);
    off();
  });
});

describe("what a page may not do", () => {
  it("gives no full access, nor a mode nobody knows, nor one to a chat with no card", async () => {
    expect((await pick("full-access"))?.why).toBeTruthy();
    expect((await pickMode({ threadId: "t-none", mode: "asks", ask: 1 }, false))?.why).toBeTruthy();
    expect(await pickMode("asks", false)).toBeNull();
    expect(engineHoldChat).not.toHaveBeenCalled();
  });

  it("loosens nothing from a paired browser, and makes it stricter from there", async () => {
    threadSays("auto-accept-edits");
    expect((await pick("auto", true))?.why).toMatch(/PC/);
    expect(nextChatModeOf("ada")).toBeUndefined();
    expect((await pick("asks", true))?.why).toBeNull();
    // Held to Ask first: what it was before is looser now.
    expect((await pick("edits", true))?.why).toMatch(/PC/);
    expect(nextChatModeOf("ada")).toBe("asks");
  });
});
