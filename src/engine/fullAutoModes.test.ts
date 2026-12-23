import { beforeEach, describe, expect, it, vi } from "vitest";

const modes = vi.hoisted(() => ({ ceiling: new Map<string, string>() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/fullAuto", () => ({ engineChatMode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./chatMode", () => ({ ceilingOf: (nodeId: string) => modes.ceiling.get(nodeId) ?? "asks" }));

import { nodesStore } from "@/store/nodes";
import { forgetTold, sendChanged } from "./fullAutoModes";

const chat = (threadId: string | undefined) => ({ kind: "terminal", payload: { name: "Builder", engine: threadId ? { threadId } : {} } });

describe("the modes of chats, told to Rust", () => {
  beforeEach(() => {
    forgetTold();
    modes.ceiling.clear();
    nodesStore.setState({ nodes: { a: chat("thread-a"), b: chat("thread-b"), c: chat(undefined) } } as never);
  });

  it("are sent once per change, and a chat with no thread is not", () => {
    modes.ceiling.set("a", "auto");
    const send = vi.fn();
    expect(sendChanged(send)).toEqual([
      ["thread-a", "auto"],
      ["thread-b", "asks"],
    ]);
    expect(sendChanged(send)).toEqual([]);
    modes.ceiling.set("a", "plan");
    expect(sendChanged(send)).toEqual([["thread-a", "plan"]]);
    expect(send).toHaveBeenCalledTimes(3);
  });
});
