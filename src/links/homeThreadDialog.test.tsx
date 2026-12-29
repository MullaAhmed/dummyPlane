// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HomeThreadDialog, openHomeThread } from "./homeThreadDialog";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let asked: string[];

beforeEach(() => {
  asked = [];
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  clearMocks();
});

/** Opens a thread of a connected upstream app whose ticket is answered by `ticket`. */
async function open(ticket: () => unknown) {
  mockIPC((cmd) => {
    asked.push(cmd);
    if (cmd === "t3_home_ticket") return ticket();
    if (cmd === "t3_home_connect") return { connected: true, port: 3773 };
  });
  await act(async () => root.render(<HomeThreadDialog />));
  await act(async () => openHomeThread({ environmentId: "e", threadId: "t" }, "w", true));
}

const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);

it("offers to connect again when the upstream app refuses the kept connection, and reads again once connected", async () => {
  await open(() => null);
  await vi.waitFor(() => expect(button("Connect again")).toBeDefined());
  expect(document.querySelector("[data-home-connect]")).toBeNull();

  await act(async () => button("Connect again")!.click());
  const input = document.querySelector<HTMLInputElement>("[data-home-connect] input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "code");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  asked = [];
  await act(async () => button("Connect")!.click());
  await vi.waitFor(() => expect(asked).toEqual(["t3_home_connect", "t3_home_ticket"]));
});

it("keeps its message and offers no new connection when the upstream app does not answer", async () => {
  await open(() => Promise.reject("T3 Code does not answer on port 3773: is it running?"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Could not read the thread"));
  expect(button("Connect again")).toBeUndefined();
  expect(asked).toEqual(["t3_home_ticket"]);
});
