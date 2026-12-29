// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientTiedStore } from "./bridge";
import { ChatVeil } from "./ChatVeil";
import { chatVeilStore, readVeils } from "./veil";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
function draw(open: boolean) {
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  act(() => root!.render(<ChatVeil open={open} />));
}

/** The page's frame under the bar and beside the rail. */
const frame = { left: 0, top: 42, right: 1394, bottom: 900, width: 1394, height: 858 };
const veil = () => document.querySelector<HTMLElement>("[data-chat-veil]");

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  chatVeilStore.setState({ veils: 0 });
  clientTiedStore.setState({ tied: false });
});

describe("the veil of the page's dialog over the app", () => {
  const page = () => {
    document.body.innerHTML = "<div data-chat-frame><iframe></iframe></div>";
    document.querySelector("iframe")!.getBoundingClientRect = () => frame as DOMRect;
    clientTiedStore.setState({ tied: true });
  };

  it("lies round the frame while a dialog is open, takes no press, and is as deep as the page's own", () => {
    page();
    draw(true);
    expect(veil()).toBeNull();
    act(() => chatVeilStore.setState({ veils: 1 }));
    expect(veil()!.dataset.open).toBe("true");
    expect([veil()!.style.top, veil()!.style.width, veil()!.style.height]).toEqual(["42px", "1394px", "858px"]);
    expect(veil()!.className).toContain("pointer-events-none");
    expect(veil()!.style.boxShadow.match(/--dp-scrim/g)).toHaveLength(1);
    act(() => chatVeilStore.setState({ veils: 2 }));
    expect(veil()!.style.boxShadow.match(/--dp-scrim/g)).toHaveLength(2);
    // Fades out, as deep as it was.
    act(() => chatVeilStore.setState({ veils: 0 }));
    expect(veil()!.dataset.open).toBeUndefined();
    expect(veil()!.style.boxShadow.match(/--dp-scrim/g)).toHaveLength(2);
  });

  it("is gone with the view", () => {
    page();
    draw(true);
    act(() => chatVeilStore.setState({ veils: 1 }));
    draw(false);
    expect(veil()).toBeNull();
  });

  it("reads a whole number of them alone", () => {
    expect([0, 2, 99, -1, 1.5, true, undefined].map(readVeils)).toEqual([0, 2, 4, null, null, null, null]);
  });
});
