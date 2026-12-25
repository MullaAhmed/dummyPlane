// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore } from "@/agentPresets/store";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { answerConfirm, usePendingConfirm } from "@/components/confirm";
import { SettingsHost } from "@/settings/SettingsPage";
import { openSettings, settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { fleetTypesStore } from "./store";
import { fleetTypesKey, GENERIC_SWITCHES, type FleetType } from "./types";

/*
 * The section inside the real Settings page: an Escape its own dialogs or fields use is theirs, and the page stays;
 * a new type's name field takes the keyboard once.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";

const type = (id: string, name: string): FleetType => ({
  id,
  name,
  description: "",
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
});

let host: HTMLDivElement;
let root: Root;
let pending: () => unknown = () => null;

/** What the confirm dialog asks now, read through its hook. */
function PendingProbe() {
  const asked = usePendingConfirm();
  pending = () => asked;
  return null;
}

beforeEach(async () => {
  const settings = new Map<string, unknown>([[fleetTypesKey(PROJECT), { types: [type("t1", "Design audit")] }]]);
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return settings.get(a.key as string) ?? null;
    if (cmd === "set_setting") return void settings.set(a.key as string, structuredClone(a.value));
    // The section's Fleet agent row asks which CLIs are on this PC.
    if (cmd === "list_agents" || cmd === "list_shells") return [];
    return undefined;
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    // The floating page, Settings with no project open: its Escape is the one a section's own dialog or field must keep.
    view: "home",
  });
  workspacesStore.setState({ workspaces: [], activeId: null });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  settingsPageStore.setState({ open: false, section: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <SettingsHost />
        <ConfirmDialog />
        <PendingProbe />
      </>,
    ),
  );
  await act(async () => openSettings("fleets"));
  await vi.waitFor(() => expect(document.querySelector("[data-fleet-type-editor]")).not.toBeNull());
});
afterEach(async () => {
  stopWaitingForSettings();
  answerConfirm(false);
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const escape = (target: Element) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const button = (label: string) => document.querySelector<HTMLButtonElement>(`[data-settings-page] button[aria-label="${label}"]`)!;
const nameField = () => document.querySelector<HTMLInputElement>("[data-fleet-type-name] input")!;

describe("the Fleets section in the Settings page", () => {
  it("opens on the section asked for, its list's row chosen", () => {
    expect(settingsPageStore.getState()).toMatchObject({ open: true, section: "fleets" });
    expect(document.querySelector('[data-settings-page] [role="tab"][aria-selected="true"]')?.textContent).toBe("Fleet types");
    expect(document.querySelector("[data-fleet-types]")).not.toBeNull();
  });

  it("answers an Escape in its delete question there, the page staying open", async () => {
    await act(async () => button("Delete").click());
    await vi.waitFor(() => expect(pending()).not.toBeNull());
    await escape(document.activeElement ?? document.body);
    await vi.waitFor(() => expect(pending()).toBeNull());
    expect(settingsPageStore.getState().open).toBe(true);
    expect(fleetTypesStore.getState().list(PROJECT).map((t) => t.name)).toEqual(["Design audit"]);
  });

  it("leaves an Escape in the name field to the field, which puts its stored name back, the page staying open", async () => {
    await act(async () => void document.querySelector<HTMLElement>('[data-fleet-type-tab="general"]')!.click());
    const field = nameField();
    await act(async () => field.focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Half typed");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await escape(field);
    expect(settingsPageStore.getState().open).toBe(true);
    expect(nameField().value).toBe("Design audit");
    expect(fleetTypesStore.getState().list(PROJECT).map((t) => t.name)).toEqual(["Design audit"]);
  });

  it("gives a new type's name the keyboard once: its rename does not take it back", async () => {
    const add = document.querySelector<HTMLButtonElement>("[data-settings-page] [data-new-fleet-type]")!;
    await act(async () => add.click());
    await vi.waitFor(() => expect(nameField().value).toBe("New fleet type"));
    expect(document.activeElement).toBe(nameField());
    const field = nameField();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Bug sweep");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // Tab moves on: the field is left, the rename saved, the field drawn again under its new name.
    await act(async () => field.blur());
    await vi.waitFor(() => expect(nameField().value).toBe("Bug sweep"));
    expect(document.activeElement).not.toBe(nameField());
  });
});
