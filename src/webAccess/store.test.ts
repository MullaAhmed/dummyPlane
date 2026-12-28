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
const modes = vi.hoisted(() => ({ onModes: vi.fn(() => () => {}), pickMode: vi.fn(() => Promise.resolve({ dp: "modeAnswer", ask: 3, why: null })) }));
vi.mock("@/chat/client/modes", () => modes);
const hearThread = vi.hoisted(() => vi.fn());
vi.mock("@/chat/client/needs", () => ({ hearThread }));
const readEveryProject = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/engine/cardsAnywhere", () => ({ readEveryProject }));
vi.mock("@/engine/clientGate", () => ({ answerClientGate: vi.fn(() => Promise.resolve()) }));
vi.mock("@/engine/sessions", () => ({ connected: vi.fn(() => Promise.resolve({})) }));
vi.mock("@/engine/link", () => ({ engineLink: { connection: null, onChange: vi.fn() } }));
const keeping = vi.hoisted(() => ({ end: vi.fn(), keep: vi.fn() }));
vi.mock("@/engine/openProject", () => ({ keepOpenProject: () => (keeping.keep(), keeping.end) }));
vi.mock("@/lib/errorToast", async (original) => ({ ...(await original<object>()), toastError }));

import { canvasAgentsStore } from "@/agents/canvasAgents";
import { backendStore } from "@/engine/browser/backend";
import { workspacesStore } from "@/store/workspaces";
import { answerPage, feedPages } from "./feed";
import { installWebAccess, setReach, setWebAccess, webAccessStore } from "./store";

const shut = { on: false, url: null, problem: null };
const off = { url: null, wifi: shut, tailscale: shut, devices: [] };
const on = { ...off, url: "http://dummyplane.localhost:4680" };

beforeEach(() => {
  vi.clearAllMocks();
  webAccessStore.setState({ access: off, busy: false, turning: [] });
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
  expect(webAccessStore.getState()).toEqual({ access: on, busy: false, turning: [] });
  expect(ipc.webAccessSay.mock.calls.map(([message]: unknown[]) => (message as { dp: string }).dp)).toEqual(["theme", "words", "browser", "agents"]);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.on", true);
  await setWebAccess(false);
  expect(webAccessStore.getState().access).toEqual(off);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.on", false);
});

it("takes a page's mode as a paired browser's, and answers that page alone", async () => {
  const said = { threadId: "open", mode: "asks", ask: 3 };
  answerPage(5, { mode: said });
  expect(modes.pickMode).toHaveBeenCalledWith(said, true);
  await vi.waitFor(() => expect(ipc.webAccessSay).toHaveBeenCalledWith({ dp: "modeAnswer", ask: 3, why: null }, 5));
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

it("closes the Wi-Fi at once while Tailscale is still opening", async () => {
  await setWebAccess(true);
  let opened = (_: unknown) => {};
  ipc.webAccessReach.mockImplementation((way: string, wanted: boolean) => (way === "tailscale" && wanted ? new Promise((done) => (opened = done)) : Promise.resolve(on)));
  const opening = setReach("tailscale", true);
  expect(webAccessStore.getState().turning).toEqual(["tailscale"]);
  await setReach("wifi", false);
  expect(ipc.webAccessReach).toHaveBeenLastCalledWith("wifi", false, true);
  expect(db.setSetting).toHaveBeenLastCalledWith("webAccess.wifi", false);
  // Called off itself while it opens: its late end neither keeps it on nor shows it turning.
  await setReach("tailscale", false);
  expect(webAccessStore.getState().turning).toEqual([]);
  opened(on);
  await opening;
  expect(db.setSetting).not.toHaveBeenCalledWith("webAccess.tailscale", true);
});

it("turned off while it starts, it stays off", async () => {
  let started = (_: unknown) => {};
  ipc.webAccessStart.mockReturnValue(new Promise((done) => (started = done)));
  const starting = setWebAccess(true);
  await vi.waitFor(() => expect(ipc.webAccessStart).toHaveBeenCalled());
  await setWebAccess(false);
  started(on);
  await starting;
  expect(ipc.webAccessStop).toHaveBeenCalledTimes(2);
  expect(webAccessStore.getState()).toEqual({ access: off, busy: false, turning: [] });
  expect(db.setSetting).not.toHaveBeenCalledWith("webAccess.on", true);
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
  expect(webAccessStore.getState()).toEqual({ access: off, busy: false, turning: [] });
  expect(db.setSetting).not.toHaveBeenCalled();
});

it("reads every project's canvases, and says an agent of one the window does not show", async () => {
  await setWebAccess(true);
  expect(readEveryProject).toHaveBeenCalled();
  await setWebAccess(false);
  vi.useFakeTimers();
  const end = feedPages();
  const said = () => ipc.webAccessSay.mock.calls.filter(([message]: unknown[]) => (message as { dp: string }).dp === "agents").length;
  try {
    for (const [n, change] of [() => canvasAgentsStore.setState({ byProject: { other: {} } }), () => workspacesStore.setState({ held: {} })].entries()) {
      ipc.webAccessSay.mockClear();
      bridge.agentsMessage.mockReturnValue({ dp: "agents", n } as { dp: string });
      change();
      vi.advanceTimersByTime(400);
      expect(said()).toBe(1);
    }
  } finally {
    end();
    vi.useRealTimers();
  }
});

it("tells the pages whether the built-in browser is on: it shows on this PC alone", () => {
  backendStore.setState({ native: false });
  const end = feedPages();
  expect(ipc.webAccessSay).toHaveBeenCalledWith({ dp: "browser", native: false, onPc: false });
  backendStore.setState({ native: true });
  expect(ipc.webAccessSay).toHaveBeenLastCalledWith({ dp: "browser", native: false, onPc: true });
  end();
  backendStore.setState({ native: null });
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

it("puts the open project in the pages' list from the first page that speaks, until web access ends", () => {
  feedPages()();
  vi.clearAllMocks();
  const end = feedPages();
  expect(keeping.keep).not.toHaveBeenCalled();
  answerPage(1, { route: "/" });
  answerPage(2, { route: "/", cwd: "C:/code/elsewhere" });
  expect(keeping.keep.mock.calls).toEqual([[]]);
  end();
  expect(keeping.end).toHaveBeenCalledTimes(1);
});
