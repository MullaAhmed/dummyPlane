// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "@/agents/agentsStore";
import { menuLayoutStore } from "@/menus/menuLayout";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { DIAL_RADIUS } from "./gesture";
import { openRadial, radialStore } from "./radialState";
import { RadialMenu } from "./RadialMenu";
import { RingPreview } from "./RingPreview";
import type { RingKind } from "./rings";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
beforeEach(async () => {
  agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "shell", available: true }], loaded: true } as never);
  workspacesStore.setState({ activeId: "w1" } as never);
  radialStore.setState({ ring: null });
  menuLayoutStore.setState({ layouts: {}, loaded: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  menuLayoutStore.setState({ layouts: {} });
});

const preview = () => [...host.querySelectorAll<HTMLElement>("[data-preview-chip]")].map((chip) => [chip.style.left, chip.style.top, chip.textContent]);
const live = () => [...host.querySelectorAll<HTMLElement>("[data-radial-slot]")].map((chip) => [chip.style.left, chip.style.top, chip.textContent]);
const openLive = (kind: RingKind) =>
  act(async () =>
    openRadial({
      kind,
      client: { x: 300, y: 300 },
      center: { x: 300, y: 300 },
      context: { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman", fleetId: "chef", groupId: "g1", at: { x: 300, y: 300 } },
      pressed: false,
      sliding: false,
      hovered: null,
    }),
  );

describe("a ring's preview", () => {
  it("draws the same chips as the live ring, in the same places, for the default and for a layout", async () => {
    await act(async () => root.render(<><RingPreview kind="terminal" /><RadialMenu /></>));
    await openLive("terminal");
    expect(preview().length).toBe(8);
    expect(preview()).toEqual(live());
    // A layout: Paste hidden. The live ring and the preview both spread seven chips again.
    await act(async () => menuLayoutStore.setState({ layouts: { "ring.terminal": { ring: ["terminal.review", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pauseResume"], more: ["terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange"], hidden: ["terminal.paste"] } } } as never));
    await act(async () => radialStore.setState({ ring: null }));
    await openLive("terminal");
    expect(preview().length).toBe(7);
    expect(preview()).toEqual(live());
  });

  it("is static and hidden from assistive technology: no gesture, no motion, a hub at rest", async () => {
    await act(async () => root.render(<RingPreview kind="canvas" />));
    const box = host.querySelector<HTMLElement>("[data-ring-preview]")!;
    expect(box.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector("[data-radial-hit]")).toBeNull();
    expect(host.querySelector("[data-radial-arc]")).toBeNull();
    expect(host.querySelector("[data-preview-hub] svg")).not.toBeNull();
    // Drawn at the live ring's size, never scaled down: scaled, its 12 px labels read under the system's floor (DS-07).
    expect(box.style.width).toBe(`${2 * DIAL_RADIUS}px`);
    expect(box.querySelector<HTMLElement>("[style*='scale']")).toBeNull();
    // The Settings pane it stands in is glass already: nothing of the preview blurs, its disc is a tint alone.
    expect(box.querySelector("[data-radial-disc]")).not.toBeNull();
    expect(box.querySelector(".dp-dial-glass")).toBeNull();
    expect(box.querySelector(".dp-dial-in")).toBeNull();
    // Every chip as it stands at rest: none lit, none greyed.
    for (const chip of host.querySelectorAll<HTMLElement>("[data-preview-chip]")) {
      expect(chip.getAttribute("aria-disabled")).toBe("false");
      expect(chip.className).not.toMatch(/(^|\s)bg-dp-accent(\s|$)/);
    }
  });
});
