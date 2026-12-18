// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOAST_TONES } from "@/components/ui/sonner";
import { readSource } from "@/theme/cssBlocks";
import { CornerWidget, WIDGET_TONES, type CornerWidgetProps } from "./CornerWidget";
import type { WidgetSnapshot } from "./snapshot";
import { wearPalette } from "./WidgetApp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = 10 * 60_000;
const snapshot: WidgetSnapshot = {
  palette: "calm",
  scheme: "light",
  waiting: [{ nodeId: "storm", title: "Storm · Waiting", detail: "<b>Which</b> branch?", where: "Alpha › Main", since: NOW - 3 * 60_000 }],
  waitingTotal: 1,
  unread: [{ id: "n1", type: "finished", tone: "success", title: "Loki · Done", label: "", where: "Alpha › Second", at: NOW - 60_000 }],
  unreadTotal: 3,
};

let host: HTMLDivElement;
let root: Root;
const props = (over: Partial<CornerWidgetProps> = {}): CornerWidgetProps => ({
  snapshot,
  now: NOW,
  collapsed: false,
  onCollapsedChange: vi.fn(),
  onGo: vi.fn(),
  onDismiss: vi.fn(),
  ...over,
});
const render = async (p: CornerWidgetProps) => act(async () => root.render(<CornerWidget {...p} />));
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.includes(name))!;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("the corner widget", () => {
  it("lists who waits, then what is unread, each with where it is and when", async () => {
    await render(props());
    const groups = [...host.querySelectorAll("section section")].map((s) => s.getAttribute("aria-label"));
    expect(groups).toEqual(["Waiting for you", "Unread"]);
    const rows = [...host.querySelectorAll("[data-row]")].map((r) => r.textContent);
    expect(rows[0]).toContain("Storm · Waiting");
    expect(rows[0]).toContain("Alpha › Main");
    expect(rows[0]).toContain("3 min ago");
    expect(rows[1]).toContain("Loki · Done");
    // The state is in the title: the place stands alone under it.
    expect(rows[1]).toContain("Alpha › Second");
    expect(rows[1]).not.toContain("Finished");
    // Three unread, one shown: the others are counted.
    expect(host.textContent).toContain("+ 2 more");
    expect(host.querySelector("[data-count]")?.textContent).toBe("4");
  });

  it("marks a question with a question mark and an agent that is Ready with the resting ring, never a check or an \"i\"", async () => {
    const unread = [
      { id: "q", type: "question" as const, tone: "info" as const, title: "Odin · Waiting", label: "", where: "Alpha › Main", at: NOW },
      { id: "r", type: "finished" as const, tone: "plain" as const, title: "Flash · Ready", label: "", where: "Alpha › Main", at: NOW },
      { id: "d", type: "finished" as const, tone: "success" as const, title: "Loki · Done", label: "", where: "Alpha › Main", at: NOW },
    ];
    await render(props({ snapshot: { ...snapshot, unread, unreadTotal: 3 } }));
    const marks = [...host.querySelectorAll('[data-row="notice"]')].map((row) => row.querySelector("[data-mark]")?.getAttribute("data-mark"));
    expect(marks).toEqual(["question", "ready", "success"]);
    // Every mark in a 16 px box, as the waiting rows' dot: their text starts on one column.
    expect(host.querySelector('[data-row="agent"] span.size-4')).not.toBeNull();
    expect(host.querySelector('[data-mark="ready"]')?.className).toContain("size-4");
  });

  it("shows an agent's message as plain text, never as markup", async () => {
    await render(props());
    expect(host.querySelector("b")).toBeNull();
    expect(host.textContent).toContain("<b>Which</b> branch?");
  });

  it("goes to the agent or the notification clicked, or only back to dummyPlane", async () => {
    const p = props();
    await render(p);
    const [agent, notice] = host.querySelectorAll<HTMLButtonElement>("[data-row]");
    await act(async () => agent.click());
    await act(async () => notice.click());
    await act(async () => host.querySelector<HTMLButtonElement>("[data-open]")!.click());
    expect(vi.mocked(p.onGo).mock.calls).toEqual([[{ kind: "agent", nodeId: "storm" }], [{ kind: "notice", id: "n1" }], []]);
  });

  it("says so quietly when nothing needs you, and waits for the first snapshot", async () => {
    await render(props({ snapshot: { ...snapshot, waiting: [], waitingTotal: 0, unread: [], unreadTotal: 0 } }));
    expect(host.querySelector("[data-quiet]")?.textContent).toBe("Nothing needs you");
    expect(host.querySelector("[data-count]")).toBeNull();
    await render(props({ snapshot: null }));
    expect(host.textContent).toContain("Loading…");
  });

  it("collapses to one line that counts them, and opens again from it", async () => {
    const p = props();
    await render(p);
    await act(async () => button("Make smaller").click());
    expect(p.onCollapsedChange).toHaveBeenCalledWith(true);
    await render({ ...p, collapsed: true });
    expect(host.querySelector("[data-corner-widget]")?.getAttribute("data-corner-widget")).toBe("collapsed");
    expect(host.textContent).toContain("1 waiting · 3 unread");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-expand]")!.click());
    expect(p.onCollapsedChange).toHaveBeenCalledWith(false);
  });

  it("hides until next time from its close button, open or collapsed", async () => {
    const p = props();
    await render(p);
    await act(async () => button("Hide until next time").click());
    await render({ ...p, collapsed: true });
    await act(async () => button("Hide until next time").click());
    expect(p.onDismiss).toHaveBeenCalledTimes(2);
  });

  it("wears the panel's tones, the toasts' own", () => {
    for (const kind of ["success", "error", "warning", "info"] as const) expect(WIDGET_TONES[kind].tone).toBe(TOAST_TONES[kind]);
  });

  it("wears the main window's palette, and ignores one it cannot read", () => {
    const element = document.createElement("html");
    wearPalette({ palette: "expressive", scheme: "dark" }, element);
    expect(element.dataset).toMatchObject({ palette: "expressive", theme: "dark" });
    wearPalette({ palette: "x\" onload", scheme: "dark" }, element);
    wearPalette({ palette: "calm", scheme: "dim" as never }, element);
    expect(element.dataset.palette).toBe("expressive");
  });

  it("is a page of its own that loads none of the canvas, the terminals or the app's stores", () => {
    const sources = ["widget/main.tsx", "widget/WidgetApp.tsx", "widget/CornerWidget.tsx", "widget/messages.ts", "ipc/widget.ts"].map(readSource).join("\n");
    for (const heavy of ["@excalidraw", "@xterm", "@/store/", "@/canvas", "@/app/theme", "sonner"]) expect(sources).not.toContain(heavy);
    // Its snapshot's module is the main window's: the widget reads only its types.
    expect(readSource("widget/WidgetApp.tsx")).toMatch(/import type \{[^}]*\} from "\.\/snapshot"/);
    expect(readSource("../widget.html")).toContain('src="/src/widget/main.tsx"');
  });
});
