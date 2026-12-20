// @vitest-environment happy-dom
import { act, Profiler } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { AgentProcess } from "@/ipc/agentRam";
import { errorToasts } from "@/lib/errorToast.testkit";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { followRows, RamChip } from "./RamChip";
import { TerminalHeader } from "./TerminalHeader";

vi.mock("@excalidraw/excalidraw", () => ({}));
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/mission/events", async (original) => ({ ...(await original<object>()), notify }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MB = 1024 ** 2;
const GB = 1024 ** 3;
const claude = { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: "s-batman" } as TerminalPayload;

const vitest: AgentProcess = { pid: 30, created: "133800000000000030", name: "vitest run", bytes: 900 * MB, stoppable: true };
const agent: AgentProcess = { pid: 20, created: "133800000000000020", name: "claude", bytes: 400 * MB, stoppable: false };
const worker: AgentProcess = { pid: 40, created: "133800000000000040", name: "vitest", bytes: 200 * MB, stoppable: true };

let listed: AgentProcess[];
let stops: unknown[];
/** What the stop answers; an Error is thrown. */
let stopAnswer: boolean | Error;
let root: Root;
let host: HTMLDivElement;

const sample = (bytes: number, nodeId = "batman") => act(async () => agentRamStore.getState().apply([{ nodeId, bytes }]));
const chip = () => host.querySelector<HTMLButtonElement>("[data-ram]");
const menu = () => document.querySelector<HTMLElement>("[data-ram-menu]");
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-process]")].map((row) => row.textContent);
const total = () => document.querySelector("[data-ram-total]")?.textContent;
const stopOf = (name: string) => document.querySelector<HTMLButtonElement>(`[aria-label="Stop ${name}"]`);

beforeEach(async () => {
  listed = [vitest, agent, worker];
  stops = [];
  stopAnswer = true;
  notify.mockClear();
  mockIPC((cmd, args) => {
    if (cmd === "agent_processes") return listed;
    if (cmd === "agent_process_stop") {
      stops.push(args);
      if (stopAnswer instanceof Error) throw stopAnswer;
      return stopAnswer;
    }
    return undefined;
  });
  agentRamStore.setState(agentRamStore.getInitialState());
  agentActivityStore.setState({ activities: {} });
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: claude });
  terminalStatusStore.getState().set("batman", { state: "running" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  clearMocks();
  vi.restoreAllMocks();
});

describe("the chip", () => {
  it("shows once a sample came, and draws again only when its figure changes", async () => {
    let draws = 0;
    await act(async () =>
      root.render(
        <Profiler id="chip" onRender={() => void draws++}>
          <RamChip nodeId="batman" />
        </Profiler>,
      ),
    );
    expect(chip()).toBeNull();
    await sample(1.91 * GB);
    expect(chip()?.textContent).toBe("1.9 GB");
    expect(chip()?.getAttribute("aria-label")).toBe("Memory: 1.9 GB");
    const before = draws;
    await sample(1.93 * GB);
    await act(async () => agentRamStore.getState().apply([{ nodeId: "batman", bytes: 1.92 * GB }, { nodeId: "robin", bytes: 5 * GB }]));
    expect(draws).toBe(before);
    await sample(2.5 * GB);
    expect(chip()?.textContent).toBe("2.5 GB");
    expect(draws).toBe(before + 1);
  });

  it("says in words that it is a lot, not by its tone alone", async () => {
    await act(async () => root.render(<RamChip nodeId="batman" />));
    await sample(4.2 * GB);
    expect(chip()?.dataset.ram).toBe("large");
    expect(chip()?.getAttribute("aria-label")).toBe("Memory: 4.2 GB, a lot for one agent");
  });

  it("stands in the header of an agent that runs, and of no other terminal", async () => {
    const header = (payload: object, state: "running" | "stopped") =>
      act(async () => root.render(<TerminalHeader nodeId="batman" payload={{ ...claude, ...payload } as TerminalPayload} status={{ state }} />));
    await sample(GB);
    await header({}, "running");
    expect(chip()).not.toBeNull();
    await header({}, "stopped");
    expect(chip()).toBeNull();
    await header({ stoppedIdle: true }, "running");
    expect(chip()).toBeNull();
    await header({ agent: "shell" }, "running");
    expect(chip()).toBeNull();
  });
});

describe("its menu", () => {
  const open = async () => {
    await act(async () => root.render(<RamChip nodeId="batman" />));
    // A figure the rows do not add up to, as a sample taken before the menu opened can be.
    await sample(5.4 * GB);
    await act(async () => chip()!.click());
  };

  it("lists the processes with their memory, and a Stop where one is offered", async () => {
    await open();
    expect(rows()).toEqual(["vitest run900 MBStop", "claude400 MB", "vitest200 MBStop"]);
    // The sum of its rows, read at the same moment, not the chip's figure of the last sample.
    expect(total()).toBe("1.5 GB");
    expect(chip()?.textContent).toBe("5.4 GB");
    expect(stopOf("claude")).toBeNull();
    // Named for a screen reader by its title, and focused itself: a second Enter presses no Stop.
    expect(document.getElementById(menu()!.getAttribute("aria-labelledby")!)?.textContent).toBe("Memory in use");
    expect(document.activeElement).toBe(menu());
  });

  it("stops one process, says so on its row and tells the agent once", async () => {
    await open();
    listed = [agent, worker];
    await act(async () => stopOf("vitest run")!.click());
    expect(stops).toEqual([{ nodeId: "batman", pid: 30, created: "133800000000000030" }]);
    expect(rows()).toEqual(["vitest runStopped", "claude400 MB", "vitest200 MBStop"]);
    expect(total()).toBe("600 MB");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("batman", expect.stringMatching(/^The user stopped "vitest run", and what it started/));
    // The button the keyboard was on is gone: it stays in the menu.
    expect(document.activeElement).toBe(menu());
  });

  it("tells the agent nothing of a process that had ended by itself, nor one that left its terminal", async () => {
    stopAnswer = false;
    await open();
    listed = [agent];
    await act(async () => stopOf("vitest run")!.click());
    expect(rows()).toEqual(["vitest runExited", "claude400 MB", "vitestExited"]);
    expect(notify).not.toHaveBeenCalled();
    stopAnswer = true;
    listed = [agent, { ...worker, pid: 50 }];
    agentActivityStore.setState({ activities: { batman: { activity: "idle", since: 0, left: true } } });
    await sample(1.4 * GB);
    await act(async () => stopOf("vitest")!.click());
    expect(stops).toHaveLength(2);
    expect(notify).not.toHaveBeenCalled();
  });

  it("says a stop that failed, and leaves the process listed", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    stopAnswer = new Error("access denied");
    await open();
    await act(async () => stopOf("vitest run")!.click());
    expect(errorToasts(error)).toEqual([{ title: "Could not stop vitest run", description: expect.stringContaining("access denied") }]);
    expect(rows()[0]).toBe("vitest run900 MBStop");
    expect(notify).not.toHaveBeenCalled();
  });

  it("reads the list again at each sample, every row in its place", async () => {
    await open();
    const cargo: AgentProcess = { pid: 60, created: "133800000000000060", name: "cargo test", bytes: 2 * GB, stoppable: true };
    listed = [cargo, { ...worker, bytes: 950 * MB }, agent];
    await sample(3 * GB);
    expect(rows()).toEqual(["vitest runExited", "claude400 MB", "vitest950 MBStop", "cargo test2.0 GBStop"]);
    expect(total()).toBe("3.3 GB");
  });
});

describe("followRows", () => {
  it("takes a pid another process was given since for another row", () => {
    const reused = { ...worker, created: "133800000000099999", name: "git" };
    expect(followRows([worker], [reused])).toEqual([{ ...worker, over: "exited" }, reused]);
  });

  it("keeps how a row ended", () => {
    const over = followRows([{ ...vitest, over: "stopped" }], []);
    expect(followRows(over, [])).toEqual([{ ...vitest, over: "stopped" }]);
  });
});
