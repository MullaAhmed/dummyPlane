// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { AGENT_IDS } from "@/ipc/pty";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore } from "./agentsStore";
import { NewFleetButton } from "./NewFleetButton";
import { placeFleet } from "./quickActions";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./quickActions", () => ({ placeFleet: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const type = (id: string, name: string, description: string): FleetType => ({
  id,
  name,
  description,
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

/** The project p1 is shown, its fleet types read (none: the repo has none). */
const repoWith = (types: FleetType[]) => {
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }], activeId: "w1", status: "ready" });
  fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });
};
/** The agents are known: the ones named are installed. */
const installed = (...ids: string[]) => agentsStore.setState({ agents: AGENT_IDS.map((id) => ({ id, available: ids.includes(id) })), loaded: true } as never);

const button = () => host.querySelector<HTMLButtonElement>("[data-new-fleet]")!;
const open = () => act(async () => void button().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

beforeEach(async () => {
  vi.mocked(placeFleet).mockClear();
  installed("claude");
  repoWith([]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  fleetTypesStore.setState({ byProject: {}, status: {} });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
});

it("makes the Generic fleet at once in a repo with no fleet type, in the middle of the view", async () => {
  await act(async () => root.render(<NewFleetButton />));
  expect(button().getAttribute("aria-label")).toBe("New fleet");
  expect(button().disabled).toBe(false);
  await act(async () => button().click());
  expect(placeFleet).toHaveBeenCalledWith();
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("lists Generic, then the repo's fleet types, and places the one picked", async () => {
  repoWith([type("t-audit", "Design audit", "A rendered design audit"), type("t-bugs", "Bug sweep", "")]);
  await act(async () => root.render(<NewFleetButton />));
  await act(async () => button().click());
  // The click opens the list: nothing is placed until a type is picked.
  expect(placeFleet).not.toHaveBeenCalled();
  await open();
  const rows = [...document.querySelectorAll<HTMLElement>("[data-fleet-type-pick]")];
  expect(rows.map((row) => row.dataset.fleetTypePick)).toEqual(["generic", "t-audit", "t-bugs"]);
  expect(rows[1].textContent).toBe("Design auditA rendered design audit");
  await act(async () => rows[2].click());
  expect(placeFleet).toHaveBeenLastCalledWith(undefined, "t-bugs");
  await open();
  await act(async () => document.querySelector<HTMLElement>('[data-fleet-type-pick="generic"]')!.click());
  expect(placeFleet).toHaveBeenLastCalledWith();
});

it("is greyed, and says what a Fleet needs, while no installed CLI runs one", async () => {
  installed("gemini");
  await act(async () => root.render(<NewFleetButton />));
  expect(button().disabled).toBe(true);
  await act(async () => button().click());
  expect(placeFleet).not.toHaveBeenCalled();
  await act(async () => button().parentElement!.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  expect(document.querySelector('[role="tooltip"]')?.textContent).toMatch(/^Needs a CLI that runs Fleets: /);
});
