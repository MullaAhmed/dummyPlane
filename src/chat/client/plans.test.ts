// The yes to a proposed plan, pressed on the Chat view's page: the app offers what the chat's card offers and refuses any
// other press.
import { beforeEach, describe, expect, it, vi } from "vitest";

// Excalidraw does not load under Vitest; the stores only reach it.
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const goAhead = vi.hoisted(() => vi.fn<(nodeId: string, mode: string) => Promise<"done" | "mode" | "unsent">>(async () => "done"));
vi.mock("@/engine/planAnswer", () => ({ goAhead }));
const threadMode = vi.hoisted(() => ({ now: "plan" as string | undefined }));
vi.mock("@/engine/chatMode", async (original) => ({ ...(await original<typeof import("@/engine/chatMode")>()), threadModeOf: () => threadMode.now }));

const { answerPlan, planFor } = await import("./plans");
const { nodesStore } = await import("@/store/nodes");
const { setTextQuestion } = await import("@/store/textQuestions");

const engine = { threadId: "th-1", model: "claude-sonnet-5-6", mode: "plan" as const, launched: true as const };
const nodeOf = (threadId: string) => (threadId === "th-1" ? "n-1" : undefined);
const press = (mode: string, key = "p-1", threadId = "th-1") => answerPlan({ threadId, key, mode }, nodeOf);

beforeEach(() => {
  goAhead.mockClear().mockResolvedValue("done");
  threadMode.now = "plan";
  nodesStore.setState({ nodes: { "n-1": { id: "n-1", kind: "terminal", workspaceId: "w1", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "D:/p", shell: "default", command: "", engine } } } } as never);
  setTextQuestion("n-1", { question: "Its plan is ready", part: "Its plan is ready", since: 1, key: "p-1", plan: true });
});

describe("the plan's card on the page", () => {
  it("says what the chat's card says: the permissions a plan may go ahead with, in Plan only", () => {
    expect(planFor("n-1", engine)).toMatchObject({ key: "p-1", title: "Its plan is ready", write: "Change it", go: [{ mode: "edits", label: "Go ahead, edit files" }, { mode: "asks", label: "Go ahead, ask first" }] });
    threadMode.now = "asks";
    expect(planFor("n-1", engine)!.go).toEqual([{ mode: "asks", label: "Go ahead" }]);
    setTextQuestion("n-1", { question: "Shall I?", part: "Shall I?", since: 1, key: "q-1" });
    expect(planFor("n-1", engine)).toBeUndefined();
  });

  it("goes ahead in the permission pressed", async () => {
    expect(await press("edits")).toBeNull();
    expect(goAhead).toHaveBeenCalledWith("n-1", "edits");
  });

  it("gives no chat more than its card would: not Auto, not another plan, not a chat it does not know", async () => {
    for (const [mode, key, threadId] of [["auto", "p-1", "th-1"], ["edits", "p-0", "th-1"], ["edits", "p-1", "th-2"]] as const) expect(await press(mode, key, threadId)).toBeNull();
    threadMode.now = "asks";
    await press("edits");
    expect(goAhead).not.toHaveBeenCalled();
  });

  it("says why when the yes did not go", async () => {
    goAhead.mockResolvedValueOnce("mode");
    expect(await press("asks")).toEqual({ dp: "notSent", threadId: "th-1", key: "p-1", why: "Could not change its permissions. Nothing was sent. Wait a moment, then press again" });
  });
});
