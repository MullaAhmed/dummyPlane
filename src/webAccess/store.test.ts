import { beforeEach, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  webAccessState: vi.fn(),
  webAccessStart: vi.fn(),
  webAccessStop: vi.fn(),
  webAccessReach: vi.fn(),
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
import { installWebAccess, setReach, setWebAccess, webAccessStore } from "./store";

const shut = { on: false, url: null, problem: null };
const off = { url: null, wifi: shut, tailscale: shut, devices: [] };
const on = { ...off, url: "http://dummyplane.localhost:4680" };

beforeEach(() => {
  vi.clearAllMocks();
  webAccessStore.setState({ access: off, busy: false, turning: null });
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
  expect(webAccessStore.getState()).toEqual({ access: on, busy: false, turning: null });
  expect(ipc.webAccessSay.mock.calls.map(([message]: unknown[]) => (message as { dp: string }).dp)).toEqual(["theme", "words", "browser", "agents"]);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.on", true);
  await setWebAccess(false);
  expect(webAccessStore.getState().access).toEqual(off);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.on", false);
});

it("reaches other devices by a press alone, and turned off and on is on this PC only", async () => {
  await setWebAccess(true);
  expect(ipc.webAccessReach).not.toHaveBeenCalled();
  const reached = { ...on, wifi: { on: true, url: "http://192.168.1.20:4680", problem: null } };
  ipc.webAccessReach.mockResolvedValue(reached);
  await setReach("wifi", true);
  expect(ipc.webAccessReach).toHaveBeenLastCalledWith("wifi", true, true);
  expect(webAccessStore.getState().access).toEqual(reached);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.wifi", true);
  await setWebAccess(false);
  expect(db.setSetting).toHaveBeenCalledWith("webAccess.wifi", false);
  expect(db.setSetting).toHaveBeenCalledWith("webAccess.tailscale", false);
  ipc.webAccessReach.mockClear();
  await setWebAccess(true);
  expect(ipc.webAccessReach).not.toHaveBeenCalled();
});

it("at the app's start, puts back what was left on, not as a press", async () => {
  db.getSetting.mockImplementation((key: string) => Promise.resolve(key !== "webAccess.wifi"));
  ipc.webAccessReach.mockResolvedValue(on);
  installWebAccess();
  await vi.waitFor(() => expect(ipc.webAccessReach).toHaveBeenCalled());
  expect(ipc.webAccessReach.mock.calls).toEqual([["tailscale", true, false]]);
});

it("not turned on, it says so and is not kept as on", async () => {
  ipc.webAccessStart.mockRejectedValue(new Error("ports in use"));
  await setWebAccess(true);
  expect(toastError).toHaveBeenCalledTimes(1);
  expect(webAccessStore.getState()).toEqual({ access: off, busy: false, turning: null });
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
