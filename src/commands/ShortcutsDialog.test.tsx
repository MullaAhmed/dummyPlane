// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { APP } from "./catalog/app";
import { COMMANDS } from "./registry";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { shortcutsWindowStore } from "./shortcutsWindow";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("lists every command of the catalog that has a key, with its key, and nothing else", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ShortcutsDialog />));
  expect(document.querySelector("[data-shortcut]")).toBeNull();
  await act(async () => void APP.find((c) => c.id === "app.shortcuts")!.run({ project: false, workspaceId: null, terminalCount: 0, terminalId: null }));
  // The dialog has the keyboard, not its cross, which would open with a ring on it.
  expect(document.activeElement).toBe(document.querySelector("[role=dialog]"));
  const rows = [...document.querySelectorAll<HTMLElement>("[data-shortcut]")];
  expect(new Set(rows.map((r) => r.dataset.shortcut))).toEqual(new Set(COMMANDS.filter((c) => c.shortcut || c.keys).map((c) => c.id)));
  const row = (id: string) => rows.find((r) => r.dataset.shortcut === id)!.textContent;
  expect(row("app.settings")).toBe("Open or close settingsCtrl+,");
  expect(row("edit.undo")).toContain("Ctrl+Z");
  await act(async () => shortcutsWindowStore.setState({ open: false }));
  await act(async () => root.unmount());
});
