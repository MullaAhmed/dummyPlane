// @vitest-environment happy-dom
import { modelProxyMessages } from "./messages";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentsStore } from "@/agents/agentsStore";
import type { ModelProxy } from "@/ipc/modelProxy";
import { ModelProxyGroup } from "./ModelProxyGroup";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { proxyModelsStore } from "./models";
import { modelProxyStore, servesTool } from "./store";

const KEY = "sk-made-up-for-the-page";
const none: ModelProxy = { on: false, url: "", speaks: "anthropic", keySet: false, supported: true, fault: null, notServed: [{ agent: "codex", why: "it speaks OpenAI's way" }] };
const kept: ModelProxy = { ...none, url: "https://gw.example", keySet: true };

const ipc = vi.hoisted(() => ({ modelProxyState: vi.fn(), modelProxySave: vi.fn(), modelProxyTurn: vi.fn(), modelProxyForget: vi.fn(), modelProxyTest: vi.fn(), toolsSignedIn: vi.fn() }));
vi.mock("@/ipc/modelProxy", () => ipc);
const listing = vi.hoisted(() => ({ agentModels: vi.fn() }));
vi.mock("@/ipc/agentModels", () => listing);
const listed = (...ids: string[]) => ids.map((id) => ({ id, label: id, efforts: [], defaultEffort: null }));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  modelProxyStore.setState({ proxy: null, signedIn: {} });
  proxyModelsStore.setState(proxyModelsStore.getInitialState());
  modelRouterStore.setState({ on: true, levels: {} });
  listing.agentModels.mockResolvedValue([]);
  agentsStore.setState({ loaded: true, agents: [{ id: "claude", available: true }, { id: "codex", available: true }] });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

const open = async (proxy: ModelProxy) => {
  ipc.modelProxyState.mockResolvedValue(proxy);
  await act(async () => root.render(<ModelProxyGroup />));
};
const button = (name: string) => [...host.querySelectorAll("button")].find((one) => one.textContent === name);
const press = (what: Element | null | undefined) => act(async () => (what as HTMLElement).click());
const field = (label: string) => host.querySelector<HTMLInputElement>(`#${CSS.escape([...host.querySelectorAll("label")].find((one) => one.textContent === label)!.htmlFor)}`)!;
const type = (into: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(into, value);
    into.dispatchEvent(new Event("input", { bubbles: true }));
  });
const toggle = () => host.querySelector<HTMLButtonElement>("[role=switch]")!;

describe("Model proxy", () => {
  it("cannot be turned on before an address and a key are kept", async () => {
    await open(none);
    expect(toggle().disabled).toBe(true);
    expect(button("Test")!.disabled).toBe(true);
    expect(button("Forget the proxy")).toBeUndefined();
  });

  it("sends the key once, then holds it nowhere", async () => {
    await open(none);
    ipc.modelProxySave.mockResolvedValue(kept);
    await type(field("Address"), "https://gw.example");
    expect(field("Key").type).toBe("password");
    await type(field("Key"), KEY);
    await press(button("Save"));
    expect(ipc.modelProxySave).toHaveBeenCalledWith("https://gw.example", KEY, "anthropic");
    expect(modelProxyStore.getState().proxy?.keySet).toBe(true);
    expect(field("Key").value).toBe("");
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(JSON.stringify(modelProxyStore.getState())).not.toContain(KEY);
  });

  it("keeps the key there when only what it speaks changes, and says a refusal in its words", async () => {
    await open(kept);
    ipc.modelProxySave.mockRejectedValue(new Error("Enter the key again: the address is another one"));
    await press(button("Both"));
    await press(button("Save"));
    expect(ipc.modelProxySave).toHaveBeenCalledWith("https://gw.example", null, "both");
    expect(host.querySelector("[role=alert]")!.textContent).toContain("Enter the key again");
  });

  it("turns on, and names the tools of this PC that do not start then", async () => {
    await open(kept);
    ipc.modelProxyTurn.mockResolvedValue({ ...kept, on: true, notServed: [...kept.notServed, { agent: "gemini", why: "" }] });
    await press(toggle());
    expect([...host.querySelectorAll("[data-proxy-not-served] li")].map((one) => one.textContent)).toEqual(["it speaks OpenAI's way"]);
  });

  it("reads its models once on, and names the levels it has none for until another is chosen", async () => {
    await open(kept);
    expect(host.querySelector("[data-proxy-lists]")).toBeNull();
    ipc.modelProxyTurn.mockResolvedValue({ ...kept, on: true });
    listing.agentModels.mockResolvedValue(listed("claude-sonnet-5-6", "claude-opus-5-6", "gpt-6.1-sol"));
    await press(toggle());
    expect(host.querySelector("[data-proxy-lists]")!.textContent).toContain("It lists 3 models");
    const missing = () => host.querySelector("[data-proxy-missing]")?.textContent;
    expect(missing()).toContain("Your proxy has no Haiku 5.5 or Fable 5.2");
    expect(missing()).toContain("Choose another model for Low and Extreme");
    const own = { agent: "claude", model: "gpt-6.1-sol" } as const;
    await act(async () => modelRouterStore.setState({ levels: { claude: { faible: own, extreme: own } } }));
    expect(missing()).toBeUndefined();
  });

  it("says why its models are not known, and reads them again when asked", async () => {
    await open({ ...kept, on: true });
    listing.agentModels.mockRejectedValue({ kind: "invalidInput", message: "Your model proxy did not list its models (404)" });
    ipc.modelProxyTest.mockResolvedValue([]);
    await press(button("Test"));
    expect(host.querySelector("[data-problem=error]")!.textContent).toContain("did not list its models (404)");
    listing.agentModels.mockResolvedValue(listed("gpt-6.1-sol"));
    await press(button("Read again"));
    expect(host.querySelector("[data-proxy-lists]")!.textContent).toContain("It lists one model");
  });

  it("claims the agents dummyPlane starts and no more, and says what is not covered", async () => {
    await open({ ...kept, on: true });
    expect(host.textContent).toContain("Agents dummyPlane starts use this address and key");
    expect(modelProxyMessages.about[0]).toMatch(/shell does not go through it/);
  });

  it("says how each way of talking went", async () => {
    await open({ ...kept, speaks: "both" });
    ipc.modelProxyTest.mockResolvedValue([
      { speaks: "anthropic", went: "works", status: 200 },
      { speaks: "openai", went: "refused", status: 401 },
    ]);
    await press(button("Test"));
    expect([...host.querySelectorAll("[data-went]")].map((one) => one.textContent)).toEqual(["Anthropic: it answers and takes the key", "OpenAI: it refuses the key (401)"]);
  });

  it("says of a tool whether it goes through, only while it is on", () => {
    expect(servesTool(kept, "codex")).toBeNull();
    expect(servesTool({ ...kept, on: true }, "codex")).toBe(false);
    expect(servesTool({ ...kept, on: true }, "claude")).toBe(true);
    expect(servesTool({ ...kept, on: true }, "ollama")).toBeNull();
  });
});
