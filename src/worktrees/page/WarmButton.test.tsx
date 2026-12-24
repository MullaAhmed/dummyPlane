// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Warm } from "@/ipc/worktree";
import { WarmButton } from "./WarmButton";

const ipc = vi.hoisted(() => ({ states: vi.fn(), warm: vi.fn() }));
vi.mock("@/ipc/worktree", () => ({ worktreeWarmStates: ipc.states, worktreeWarm: ipc.warm }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = async (state: Warm, path = "C:/code/proj.worktrees/a") => {
  ipc.states.mockResolvedValue([state]);
  await act(async () => root.render(<WarmButton project="C:/code/proj" path={path} />));
};
const button = () => host.querySelector("button");

it("shows nothing for a worktree without Rust", async () => {
  await show({ state: "noRust" });
  expect(host.textContent).toBe("");
});

it("is disabled with its reason when it cannot copy", async () => {
  for (const [state, words] of [
    [{ state: "present" }, "there already"],
    [{ state: "elsewhere" }, "builds elsewhere"],
    [{ state: "notCopied", why: "the disk would be left with less than 20 GB" }, "less than 20 GB"],
  ] as [Warm, string][]) {
    await show(state, `C:/code/proj.worktrees/${state.state}`);
    expect(button()!.disabled).toBe(true);
    expect(host.textContent).toContain(words);
  }
});

it("copies when asked, asking again while it copies, and says when it is in place", async () => {
  await show({ state: "ready" });
  expect(button()!.disabled).toBe(false);
  ipc.warm.mockResolvedValueOnce({ state: "copying", bytes: 5e9, left: 20 }).mockResolvedValueOnce({ state: "copied", bytes: 5e9 });
  await act(async () => button()!.click());
  expect(ipc.warm).toHaveBeenCalledTimes(2);
  expect(ipc.warm).toHaveBeenCalledWith("C:/code/proj", "C:/code/proj.worktrees/a");
  expect(host.textContent).toContain("Copied");
});
