// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { CommandContext } from "@/commands/command";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { stopTerminal } from "@/nodes/terminal/registry";
import { CommandItem } from "./CommandItem";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/nodes/terminal/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/nodes/terminal/registry")>()),
  stopTerminal: vi.fn(),
  terminalSelection: vi.fn(() => ""),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ctx: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman" };
let host: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
});
beforeEach(() => {
  terminalStatusStore.getState().set("batman", { state: "running" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearMocks();
  document.body.replaceChildren();
});

const show = (...rows: React.ReactNode[]) =>
  act(async () =>
    root.render(
      <DropdownMenu open>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>{rows}</DropdownMenuContent>
      </DropdownMenu>,
    ),
  );
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (id: string) => document.querySelector<HTMLElement>(`[data-command="${id}"]`)!;

describe("a row drawn from a command", () => {
  it("shows the command's glyph and its full name", async () => {
    await show(<CommandItem id="terminal.review" ctx={ctx} />);
    expect(rows().map((r) => r.textContent)).toEqual(["Review changes"]);
    expect(row("terminal.review").querySelector("svg")).not.toBeNull();
  });

  it("shows the command's registered key at the right, and none for a command with no key", async () => {
    await show(<CommandItem id="app.settings" ctx={ctx} />, <CommandItem id="terminal.review" ctx={ctx} />);
    const key = row("app.settings").querySelector('[data-slot="dropdown-menu-shortcut"]');
    expect(key?.textContent).toBe("Ctrl+,");
    expect(row("terminal.review").querySelector('[data-slot="dropdown-menu-shortcut"]')).toBeNull();
  });

  it("greys a command that cannot run now by its ink, never by opacity, and does not run it", async () => {
    // Copy: nothing is selected in the terminal.
    await show(<CommandItem id="terminal.copy" ctx={ctx} />);
    const copy = row("terminal.copy");
    expect(copy.getAttribute("aria-disabled")).toBe("true");
    expect(copy.className).toContain("text-dp-text-3");
    expect(copy.className).toContain("data-disabled:opacity-100");
    // Its reason is the hint of a wrapper, since a disabled row takes no pointer.
    expect(copy.parentElement?.tagName).toBe("SPAN");
  });

  it("draws a command that ends something in danger ink, and runs it once", async () => {
    await show(<CommandItem id="terminal.stop" ctx={ctx} />);
    expect(row("terminal.stop").getAttribute("data-variant")).toBe("destructive");
    await act(async () => row("terminal.stop").click());
    expect(stopTerminal).toHaveBeenCalledWith("batman");
  });

  it("draws nothing for a command that does not apply here, and takes the menu's own way to run when given one", async () => {
    // Expand: the terminal is not minimized.
    const own = vi.fn();
    const before = vi.fn();
    await show(<CommandItem id="terminal.expand" ctx={ctx} />, <CommandItem id="terminal.duplicate" ctx={ctx} run={own} before={before} />);
    expect(rows().map((r) => r.textContent)).toEqual(["Duplicate"]);
    await act(async () => row("terminal.duplicate").click());
    expect(before).toHaveBeenCalledOnce();
    expect(own).toHaveBeenCalledOnce();
  });
});
