// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startShownStore } from "@/agents/startQuestion";
import { TooltipProvider } from "@/components/ui/tooltip";
import { invoke } from "@tauri-apps/api/core";
import { onFlushAll } from "@/lib/flush";
import { KeepRunningView } from "@/settings/sections/KeepRunningGroup";
import { KeepRunningNotice } from "@/shell/KeepRunningNotice";
import { guardQuit } from "@/studio/studioStore";
import { webAccessStore } from "@/webAccess/store";
import { saveBeforeClose } from "./close";
import { installBringBack } from "./bringBack";
import { keepRunningStore, loadKeepRunning, setKeepRunning } from "./keepRunning";
import { nativeNotificationsStore } from "./nativeNotifications";
import { notifyPerson } from "./osNotify";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const win = vi.hoisted(() => ({ isFocused: vi.fn(() => Promise.resolve(false)), requestUserAttention: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win, UserAttentionType: { Critical: 1, Informational: 2 } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("@excalidraw/excalidraw", () => ({}));

/** What Rust answers, by command; one that is an Error is refused. */
let rust: Record<string, unknown>;
const asked = (command: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === command).map(([, args]) => args);
let root: Root;
let saved: number;
let stopSaving: () => void;
const event = () => ({ preventDefault: vi.fn() });
const press = (words: string) => act(async () => [...document.querySelectorAll("button")].find((one) => one.textContent === words)!.click());

beforeEach(() => {
  rust = {};
  vi.mocked(invoke).mockReset().mockImplementation(async (command) => {
    const answer = rust[command as string];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  keepRunningStore.setState({ on: false, signIn: "off", telling: false });
  nativeNotificationsStore.setState({ enabled: true });
  saved = 0;
  stopSaving = onFlushAll(() => void saved++) as unknown as () => void;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  if (typeof stopSaving === "function") stopSaving();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("closing the window", () => {
  it("ends the app as it did, saved first, with the setting off", async () => {
    rust.keep_running_close = "quit";
    const close = event();
    await saveBeforeClose(close);
    expect(close.preventDefault).not.toHaveBeenCalled();
    expect(saved).toBe(1);
  });

  it("only hides it with the setting on: saved, and unsaved code asks nothing", async () => {
    rust.keep_running_close = "hidden";
    const release = guardQuit(() => true);
    const close = event();
    await saveBeforeClose(close);
    release();
    expect(close.preventDefault).toHaveBeenCalledOnce();
    expect(saved).toBe(1);
    expect(asked("keep_running_show")).toEqual([]);
  });

  it("comes back to ask about unsaved code when Quit was picked by the clock", async () => {
    rust.keep_running_close = "quit";
    const release = guardQuit(() => true);
    const close = event();
    await saveBeforeClose(close);
    release();
    expect(close.preventDefault).toHaveBeenCalledOnce();
    expect(asked("keep_running_show")).toEqual([{ onlyIfAway: false }]);
    expect(saved).toBe(0);
  });

  it("never ends an app that was to go on because Rust did not answer", async () => {
    rust.keep_running_close = new Error("gone");
    keepRunningStore.setState({ on: true });
    const close = event();
    await saveBeforeClose(close);
    expect(close.preventDefault).toHaveBeenCalledOnce();
  });

  it("says in words, the first time, that it goes on, and then hides it; or quits", async () => {
    rust.keep_running_close = "tell";
    await act(async () => root.render(<KeepRunningNotice />));
    const close = event();
    await act(async () => saveBeforeClose(close));
    expect(close.preventDefault).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain("Your agents and paired browsers go on");
    expect(asked("keep_running_hide")).toEqual([]);
    await press("Close the window");
    expect(asked("keep_running_hide")).toHaveLength(1);
    expect(keepRunningStore.getState().telling).toBe(false);
    await act(async () => saveBeforeClose(event()));
    await press("Quit");
    expect(asked("keep_running_quit")).toHaveLength(1);
  });
});

describe("a question while the window is hidden", () => {
  const notice = { tag: "wait:a:1", nodeId: "a", title: "A · Waiting", body: "Runs a command", calls: true };
  const back = () => asked("keep_running_show");
  const browsers = (url: string | null) => webAccessStore.setState((s) => ({ access: { ...s.access, url } }));
  let off: () => void;
  beforeEach(() => void (off = installBringBack()));
  afterEach(() => (off(), browsers(null)));

  it("is a Windows notification, and the window stays where it is", async () => {
    expect(await notifyPerson({ ...notice, onlyHere: true })).toBe(true);
    expect(back()).toEqual([]);
  });

  it("brings the window back where no notification can say it, and not both", async () => {
    nativeNotificationsStore.setState({ enabled: false });
    expect(await notifyPerson(notice)).toBe(false);
    expect(asked("toast_show")).toEqual([]);
    expect(back()).toEqual([{ onlyIfAway: true }]);
    nativeNotificationsStore.setState({ enabled: true });
    rust.toast_show = new Error("disabledForApplication");
    expect(await notifyPerson(notice)).toBe(false);
    expect(back()).toHaveLength(2);
  });

  it("leaves it hidden for one a paired browser may answer, and for a finish", async () => {
    nativeNotificationsStore.setState({ enabled: false });
    browsers("http://dummyplane.localhost:4680");
    await notifyPerson(notice);
    expect(back()).toEqual([]);
    await notifyPerson({ ...notice, onlyHere: true });
    expect(back()).toHaveLength(1);
    browsers(null);
    await notifyPerson({ ...notice, calls: false });
    expect(back()).toHaveLength(1);
  });

  it("brings it back for what others wrote in the project's setup, which is asked in the window alone", () => {
    startShownStore.setState({ shown: { projectId: "p" } as never });
    startShownStore.setState({ shown: null });
    expect(back()).toEqual([{ onlyIfAway: true }]);
  });
});

describe("the two switches", () => {
  const view = (on: boolean, signIn: Parameters<typeof KeepRunningView>[0]["signIn"]) =>
    act(async () =>
      root.render(
        <TooltipProvider>
          <KeepRunningView on={on} signIn={signIn} onKeep={() => undefined} onSignIn={() => undefined} />
        </TooltipProvider>,
      ),
    );
  const row = (id: string) => document.querySelector(`[data-setting="${id}"]`);

  it("are off at first, and the start at sign-in is offered only with the first on", async () => {
    await view(false, "off");
    expect(row("keep-running")!.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    expect(row("sign-in")).toBeNull();
    await view(true, "off");
    expect(row("sign-in")!.querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
    await view(true, "unavailable");
    expect(row("sign-in")).toBeNull();
  });

  it("say what Windows or another copy of the app decided", async () => {
    await view(true, "offInWindows");
    expect(row("sign-in")!.textContent).toContain("Task Manager");
    await view(true, "otherCopy");
    expect(row("sign-in")!.textContent).toContain("Another copy");
    expect(row("sign-in")!.querySelector('[role="switch"]')!.hasAttribute("disabled")).toBe(true);
  });

  it("show what Rust made of a press, and stay as they were when it refused", async () => {
    rust.keep_running_set = { on: true, signIn: "off" };
    await setKeepRunning(true);
    expect(keepRunningStore.getState()).toMatchObject({ on: true, signIn: "off" });
    rust.keep_running_set = new Error("no mark");
    await setKeepRunning(false);
    expect(keepRunningStore.getState().on).toBe(true);
    // At boot they are only read.
    rust.keep_running_state = { on: false, signIn: "off" };
    vi.mocked(invoke).mockClear();
    await loadKeepRunning();
    expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual(["keep_running_state"]);
  });
});
