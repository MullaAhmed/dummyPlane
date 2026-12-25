import { beforeEach, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  webAccessState: vi.fn(),
  webAccessStart: vi.fn(),
  webAccessStop: vi.fn(),
  webAccessForget: vi.fn(),
  webAccessSay: vi.fn(() => Promise.resolve()),
  onWebAccessTold: vi.fn((_heard: (told: { page: number; message: unknown }) => void) => Promise.resolve(() => {})),
}));
const db = vi.hoisted(() => ({ getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));
const bridge = vi.hoisted(() => ({
  agentsMessage: vi.fn(() => ({ dp: "agents" })),
  themeMessage: vi.fn(() => ({ dp: "theme" })),
  wordsMessage: vi.fn(() => ({ dp: "words" })),
  handedMessage: vi.fn(() => ({ dp: "handed" })),
  bringBack: vi.fn(() => Promise.resolve()),
  goBack: vi.fn(() => Promise.resolve()),
  nodeOfThread: vi.fn((thread: string) => (thread === "open" ? "node" : undefined)),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@/ipc/webAccess", () => ipc);
vi.mock("@/ipc/db", async (original) => ({ ...(await original<object>()), ...db }));
vi.mock("@/chat/client/bridge", () => bridge);
vi.mock("@/engine/clientGate", () => ({ answerClientGate: vi.fn(() => Promise.resolve()) }));
vi.mock("@/engine/sessions", () => ({ connected: vi.fn(() => Promise.resolve({})) }));
vi.mock("@/engine/link", () => ({ engineLink: { connection: null, onChange: vi.fn() } }));
vi.mock("@/lib/errorToast", async (original) => ({ ...(await original<object>()), toastError }));

import { answerPage } from "./feed";
import { installWebAccess, setWebAccess, webAccessStore } from "./store";

const on = { url: "http://dummyplane.localhost:4680", devices: [] };
const off = { url: null, devices: [] };

beforeEach(() => {
  vi.clearAllMocks();
  ipc.webAccessStart.mockResolvedValue(on);
  ipc.webAccessStop.mockResolvedValue(off);
});

it("stays off at the start until the person turned it on", async () => {
  db.getSetting.mockResolvedValue(undefined);
  installWebAccess();
  await vi.waitFor(() => expect(db.getSetting).toHaveBeenCalled());
  await Promise.resolve();
  expect(ipc.webAccessStart).not.toHaveBeenCalled();
});

it("turned on, it tells the pages what stands and is kept; off, it is forgotten", async () => {
  await setWebAccess(true);
  expect(webAccessStore.getState()).toEqual({ access: on, busy: false });
  expect(ipc.webAccessSay.mock.calls.map(([message]: unknown[]) => (message as { dp: string }).dp)).toEqual(["theme", "words", "browser", "agents"]);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.on", true);
  await setWebAccess(false);
  expect(webAccessStore.getState().access).toEqual(off);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.on", false);
});

it("not turned on, it says so and is not kept as on", async () => {
  ipc.webAccessStart.mockRejectedValue(new Error("ports in use"));
  await setWebAccess(true);
  expect(toastError).toHaveBeenCalledTimes(1);
  expect(webAccessStore.getState()).toEqual({ access: off, busy: false });
  expect(db.setSetting).not.toHaveBeenCalled();
});

it("answers a page alone, and never moves this PC's view", () => {
  answerPage(3, { who: [] });
  expect(ipc.webAccessSay).toHaveBeenCalledWith({ dp: "handed" }, 3);
  answerPage(3, { route: "/env/open" });
  answerPage(3, { route: "/settings" });
  answerPage(3, { route: "/env/%E0%A4%A" });
  expect(bridge.bringBack).not.toHaveBeenCalled();
  answerPage(3, { route: "/env/closed" });
  expect(bridge.bringBack).toHaveBeenCalledWith("closed", false);
  answerPage(3, null);
});
