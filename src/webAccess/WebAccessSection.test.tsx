// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Right } from "@/host/wire";
import type { PairedBrowser, WebAccess } from "@/ipc/webAccess";

const ipc = vi.hoisted(() => ({ webAccessLink: vi.fn() }));
const kept = vi.hoisted(() => ({ refreshWebAccess: vi.fn(() => Promise.resolve()), setReach: vi.fn(), setWebAccess: vi.fn(), forgetBrowser: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/ipc/webAccess", () => ipc);
vi.mock("./store", async () => {
  const { createStore, useStore } = await import("zustand");
  const store = createStore(() => ({ access: null as unknown, turning: [], busy: false }));
  return { ...kept, webAccessStore: store, useWebAccess: (pick: (state: object) => unknown) => useStore(store, pick) };
});

import WebAccessSection from "./WebAccessSection";
import { webAccessStore } from "./store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shut = { on: false, url: null, problem: null };
const pc: WebAccess = { url: "http://dummyplane.localhost:4680", wifi: shut, tailscale: shut, devices: [] };
const overWifi: WebAccess = { ...pc, wifi: { on: true, url: "http://192.168.1.20:4680", problem: null } };
const link = "http://192.168.1.20:4680/pair#0AB1CD2EF3";

let host: HTMLElement;
let root: Root;
const show = (access: WebAccess) => act(async () => webAccessStore.setState({ access }));
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const press = (name: string) => act(async () => button(name)!.click());
const shownLink = () => host.querySelector("[data-pairing-link]")?.textContent;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  ipc.webAccessLink.mockResolvedValue({ url: link, seconds: 300, qr: { size: 29, path: "M0 0h7v1h-7z" } });
  webAccessStore.setState({ access: overWifi });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<WebAccessSection />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

it("shows a link with its picture, until it is too old", async () => {
  await press("Pair a device over Wi-Fi");
  expect(ipc.webAccessLink).toHaveBeenCalledWith("wifi");
  expect(shownLink()).toBe(link);
  expect(host.querySelector('svg[role="img"] path')?.getAttribute("d")).toBe("M0 0h7v1h-7z");
  await act(async () => vi.advanceTimersByTime(300_000));
  expect(shownLink()).toBeUndefined();
  expect(host.textContent).toContain("This link has expired");
});

it("takes the link away once it paired a device, or its way closed", async () => {
  const device = { id: "1", name: "Safari on iPhone", rights: ["chats", "app", "terminals"] satisfies Right[], connected: true, seen: Date.now() };
  await press("Pair a device over Wi-Fi");
  // Another way's device, or one paired before, is not the link's.
  await show({ ...overWifi, devices: [{ ...device, way: "pc", paired: Date.now() }, { ...device, id: "2", way: "wifi", paired: Date.now() - 1 }] });
  expect(shownLink()).toBe(link);
  await show({ ...overWifi, devices: [{ ...device, way: "wifi", paired: Date.now() }] });
  expect(shownLink()).toBeUndefined();
  expect(host.textContent).toContain("Wi-Fi · Connected now");

  await show(overWifi);
  await act(async () => vi.advanceTimersByTime(1000));
  await press("Pair a device over Wi-Fi");
  expect(shownLink()).toBe(link);
  await show({ ...pc, wifi: { on: true, url: null, problem: "otherNetwork" } });
  await show(overWifi);
  expect(shownLink()).toBeUndefined();
});

it("says what a paired device can do and what the Wi-Fi risks, before either is on", async () => {
  await show(pc);
  expect(host.textContent).toContain("A paired device can control your agents and run commands on this PC.");
  expect(host.textContent).toContain("Wi-Fi access is not encrypted: someone on that network could read your chats, or take over a paired device and run commands on this PC");
});

it("says which browsers have their chats only, and how they get the whole app", async () => {
  const full: PairedBrowser = { id: "1", name: "Edge", way: "pc", rights: ["chats", "app", "terminals"], paired: 0, seen: 0, connected: true };
  const row = (id: string) => host.querySelector(`[data-paired-browser="${id}"]`)?.textContent;
  await show({ ...pc, devices: [full] });
  expect(host.textContent).not.toContain("hats only");
  await show({ ...pc, devices: [full, { ...full, id: "2", rights: ["chats", "unknown"] }] });
  expect(row("1")).not.toContain("Chats only");
  expect(row("2")).toContain("This PC · Connected now · Chats only");
  expect(host.textContent).toContain("gets the whole app once you pair it again");
});

it("on another network, opens it by the person's press alone", async () => {
  await show({ ...pc, wifi: { on: true, url: null, problem: "otherNetwork" }, tailscale: { on: true, url: null, problem: "noHttps" } });
  expect(host.textContent).toContain("this is not the network you turned it on for");
  expect(host.textContent).toContain("no HTTPS certificates yet");
  expect(kept.setReach).not.toHaveBeenCalled();
  await press("Allow on this network");
  expect(kept.setReach).toHaveBeenCalledWith("wifi", true);
});
