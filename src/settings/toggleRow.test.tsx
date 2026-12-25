// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToggleRow } from "./parts";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const toggle = () => host.querySelector<HTMLElement>('[role="switch"]')!;

function Row({ disabled }: { disabled?: boolean }) {
  const [on, setOn] = useState(false);
  return <ToggleRow label="Stop finished agents" hint={<>Its screen is kept <button type="button">Read more</button></>} checked={on} disabled={disabled} onCheckedChange={setOn} />;
}

describe("an on/off row", () => {
  it("is a switch named by the setting's name alone, described by what it does, and turned from its words", async () => {
    await act(async () => root.render(<Row />));
    expect(toggle().getAttribute("aria-label")).toBe("Stop finished agents");
    expect(document.getElementById(toggle().getAttribute("aria-describedby")!)?.textContent).toContain("Its screen is kept");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    await act(async () => host.querySelector<HTMLElement>("label span")!.click());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
  });

  it("leaves a button in its hint its own press: the label hands it to no switch", async () => {
    await act(async () => root.render(<Row />));
    // Space and Enter on a button are a click too. happy-dom turns the switch even so; a browser heeds the cancel.
    const press = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => void host.querySelector("label button")!.dispatchEvent(press));
    expect(press.defaultPrevented).toBe(true);
  });

  it("greyed, says so and does not turn", async () => {
    await act(async () => root.render(<Row disabled />));
    await act(async () => toggle().click());
    expect(toggle().hasAttribute("disabled")).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("false");
  });
});
