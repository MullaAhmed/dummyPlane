// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { nodesStore, terminalOf } from "@/store/nodes";
import { RouterFollowRow } from "./RouterFollowRow";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const agent = (router?: boolean, more: object = {}) => ({ workspaceId: "w1", kind: "terminal" as const, payload: { agent: "claude", ...(router === undefined ? {} : { router }), ...more } as never });
const switchOf = (id: string) => terminalOf(nodesStore.getState().nodes[id])?.router;

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(toast.success).mockClear();
  modelRouterStore.setState({ on: false });
  // A shell's switch can do nothing, and one that says what Settings says follows it: neither is counted.
  nodesStore.setState({ nodes: { a: agent(true), b: agent(true), same: agent(false), unset: agent(), shell: agent(true, { agent: "shell" }) } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<RouterFollowRow />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

it("says how many keep their own switch, has them all follow, and undoes it", async () => {
  expect(host.textContent).toContain("2 agents keep their own switch on");
  await act(async () => host.querySelector("button")!.click());
  expect([switchOf("a"), switchOf("b"), switchOf("same"), switchOf("shell")]).toEqual([undefined, undefined, false, true]);
  // Nothing apart, nothing shown.
  expect(host.textContent).toBe("");
  const [said, options] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
  expect(said).toBe("2 agents follow Settings");
  await act(async () => options.action.onClick());
  expect([switchOf("a"), switchOf("b")]).toEqual([true, true]);
});
