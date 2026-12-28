// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";

const toastError = vi.fn();
vi.mock("@/lib/errorToast", () => ({ toastError, logError: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/clientGate", () => ({ answerClientGate: () => Promise.resolve() }));
vi.mock("@/engine/link", () => ({ engineLink: { link: { phase: "connected", generation: 1 }, connection: { url: "http://127.0.0.1:1" }, want: () => undefined, onChange: () => () => undefined } }));
vi.mock("@/ipc/chatClient", () => ({ chatClientOpen: () => Promise.resolve({ available: false, url: "" }) }));

const { chatClientStore, openChatClient } = await import("./ChatClientWorkspace");

it("says on screen that the build has no full Chat view, and how to get it, beside showing the older one", async () => {
  vi.stubGlobal("fetch", () => Promise.resolve({ json: () => Promise.resolve({ environmentId: "e" }) }));
  openChatClient();
  await vi.waitFor(() => expect(chatClientStore.getState()).toEqual({ page: "off", error: null }));
  expect(toastError).toHaveBeenCalledOnce();
  const [title, { next }] = toastError.mock.calls[0] as [string, { next: string }];
  expect(title).toMatch(/no full Chat view/);
  expect(next).toContain("scripts/build-test-app.mjs");
});
