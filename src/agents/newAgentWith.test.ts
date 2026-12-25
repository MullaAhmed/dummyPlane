// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore } from "@/engine/chatStore";
import { nodesStore } from "@/store/nodes";
import { newAgentWith } from "./newAgentWith";

const mocks = vi.hoisted(() => ({ launch: vi.fn(), send: vi.fn(), toast: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./launchAgent", () => ({ launchAgent: mocks.launch, defaultLaunchOptions: () => ({}) }));
vi.mock("./arrivals", () => ({ arriveLaunched: vi.fn() }));
vi.mock("@/engine/chatSession", () => ({ sendChatLine: mocks.send }));
vi.mock("@/lib/errorToast", () => ({ toastError: mocks.toast }));

beforeEach(() => {
  vi.clearAllMocks();
  chatStore.setState({ drafts: {} });
  nodesStore.setState({ nodes: { new: { workspaceId: "w1", kind: "terminal", payload: {} } } as never });
  mocks.launch.mockResolvedValue("new");
  mocks.send.mockResolvedValue(undefined);
});

const draft = () => chatStore.getState().drafts.new;

describe("a task from the command bar", () => {
  it("is sent to the agent it starts, and written nowhere else", async () => {
    expect(await newAgentWith("Fix the sign-in")).toBe(true);
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith("new", "Fix the sign-in");
    expect(draft()).toBeUndefined();
  });

  it("that did not arrive waits in the new card's field, the bar cleared and no toast", async () => {
    mocks.send.mockRejectedValue(new Error("not sent"));
    expect(await newAgentWith("Fix the sign-in")).toBe(true);
    expect(draft()).toBe("Fix the sign-in");
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("goes above what was typed in that field meanwhile", async () => {
    mocks.send.mockImplementation(async () => {
      chatStore.getState().setDraft("new", "and the tests");
      throw new Error("not sent");
    });
    await newAgentWith("Fix the sign-in");
    expect(draft()).toBe("Fix the sign-in\nand the tests");
  });

  it("stays with the bar when its card was closed meanwhile", async () => {
    mocks.send.mockImplementation(async () => {
      nodesStore.setState({ nodes: {} });
      throw new Error("not sent");
    });
    expect(await newAgentWith("Fix the sign-in")).toBe(false);
    expect(draft()).toBeUndefined();
  });

  it("stays with the bar, with a toast, when no card was made", async () => {
    mocks.launch.mockRejectedValue(new Error("no such folder"));
    expect(await newAgentWith("Fix the sign-in")).toBe(false);
    expect(mocks.toast).toHaveBeenCalledOnce();
  });
});
