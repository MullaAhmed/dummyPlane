// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { fleetTypesMessages } from "@/fleetTypes/messages";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { FleetNode } from "./FleetNode";
import { FleetTypeMark } from "./FleetTypeMark";

/** A fleet's type on its header (docs/design/fleets.md, "On the Fleet"; card 8a). */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("../terminal/registry", () => ({
  mountTerminal: vi.fn(),
  unmountTerminal: vi.fn(),
  layoutTerminal: vi.fn(),
  canvasMoved: vi.fn(),
  markForAutostart: vi.fn(),
  relaunchTerminal: vi.fn(),
  focusTerminal: vi.fn(),
}));
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const audit: FleetType = {
  id: "t-audit",
  name: "Design audit",
  description: "A rendered, multi-skill design and UX audit",
  playbook: "",
  roles: [],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  modelRouterStore.setState({ on: false, levels: {} });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
    status: "ready",
  });
  mockIPC((cmd, args) => ((cmd === "get_setting" && (args as { key: string }).key === "fleetTypes.p1" ? { types: [audit] } : null)));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  nodesStore.setState({ nodes: {} });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

async function render(node: ReactElement, fleetTypeId?: string) {
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", ...(fleetTypeId ? { fleetTypeId } : {}) } });
  await act(async () => root.render(node));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const mark = () => host.querySelector<HTMLElement>("[data-fleet-type]");

it("names the fleet's type in a tag the keyboard reaches, for its hint", async () => {
  await render(<FleetTypeMark nodeId="chef" />, "t-audit");
  expect(mark()!.textContent).toBe("Design audit");
  expect(mark()!.tabIndex).toBe(0);
  // Its hint says the name whole (the tag cuts a long one), then the description.
  expect(fleetTypesMessages.typeHint(audit.name, audit.description)).toBe("Design audit: A rendered, multi-skill design and UX audit");
});

it("marks a type deleted since the fleet was made, once the project's types are read", async () => {
  await render(<FleetTypeMark nodeId="chef" />, "t-gone");
  expect(mark()!.textContent).toBe(fleetTypesMessages.deletedMark);
  expect(mark()!.className).toContain("text-dp-wait");
});

it("shows nothing for Generic", async () => {
  await render(<FleetTypeMark nodeId="chef" />);
  expect(mark()).toBeNull();
});

it("stands in the Fleet's header beside its name", async () => {
  await render(<FleetNode nodeId="chef" />, "t-audit");
  expect(host.querySelector("header [data-fleet-type]")!.textContent).toBe("Design audit");
});
