// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { ptySendText } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { idleStoppable } from "./idleStop";
import { heardFrom, heardFromCommandBar, setManager } from "./manager";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn() }) }));

const agent = { title: "Claude · code", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s1" } as const;

const payloadOf = (id: string) => terminalOf(nodesStore.getState().nodes[id])!;
const marked = (id: string) => payloadOf(id).coordinator === true;
/** The Undo of the toast shown last. */
const undo = () => (vi.mocked(toast.success).mock.lastCall![1] as unknown as { action: { onClick: () => void } }).action.onClick();

beforeEach(async () => {
  mockIPC(() => undefined);
  const create = (id: string, extra: Partial<TerminalPayload> = {}) => nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { ...agent, ...extra } });
  await create("batman");
  await create("judge", { decider: true });
  await create("boss", { role: "manager" } as Partial<TerminalPayload>);
  await create("shell", { agent: "shell" });
});

afterEach(async () => {
  nodesStore.setState({ nodes: {} });
  vi.mocked(toast.success).mockClear();
  clearMocks();
});

describe("an agent told in words that it is the manager", () => {
  it("is marked, so it no longer sleeps, and says so with an Undo", () => {
    expect(idleStoppable(nodesStore.getState().nodes.batman)).toBe(true);
    heardFrom("batman", "you are the manager, spawn one agent per card");
    expect(marked("batman")).toBe(true);
    expect(idleStoppable(nodesStore.getState().nodes.batman)).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Batman is now a Manager", expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }));
  });

  it("is never marked by words again once the user undid it", () => {
    heardFrom("batman", "you are the manager");
    undo();
    expect(marked("batman")).toBe(false);
    heardFrom("batman", "you are the manager");
    expect(marked("batman")).toBe(false);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("nor once they switched it off by hand", () => {
    setManager("batman", true);
    setManager("batman", false);
    heardFrom("batman", "you are the manager");
    expect(marked("batman")).toBe(false);
    // By hand it goes on as before.
    setManager("batman", true);
    expect(payloadOf("batman")).not.toHaveProperty("coordinatorOff", true);
    expect(marked("batman")).toBe(true);
  });

  it("is told nothing again while it is one", () => {
    heardFrom("batman", "you are the manager");
    heardFrom("batman", "you are the manager");
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it.each(["judge", "boss", "shell"])("leaves %s, which the switch is not offered to", (id) => {
    heardFrom(id, "you are the manager");
    expect(marked(id)).toBe(false);
  });

  it("is not marked by what dummyPlane types into it, short enough to read as typing", async () => {
    await ptySendText("batman", "Do the card. You are the manager.");
    heardFrom("batman", "Do the card. You are the manager.");
    expect(marked("batman")).toBe(false);
  });

  it("is marked by the command bar, whose words reach it as a paste", async () => {
    await ptySendText("batman", "you are the manager");
    heardFromCommandBar(["batman"], "you are the manager");
    expect(marked("batman")).toBe(true);
  });
});
