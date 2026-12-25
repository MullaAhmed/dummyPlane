// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatPhase } from "@/engine/reducer";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { useBlockedReport, type BlockedReport } from "./blocked";
import { ChatBody } from "./ChatBody";
import { ChatCard } from "./ChatCard";
import { chatWord } from "./chatWord";
import type { ChatShown } from "./shown";
import { actionsOf, shownOf } from "./testShape";

vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement;

async function draw(ui: ReactNode) {
  host = root ? host : document.createElement("div");
  document.body.append(host);
  root ??= createRoot(host);
  await act(async () => root!.render(ui));
}
const body = (extra: Partial<ChatShown>) => draw(<ChatBody shown={shownOf(extra)} actions={actionsOf()} />);

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  nodesStore.setState({ nodes: {} });
});

const WHY = "May I run the migration on staging?\n\nIt is mcp__staging__run_migration, and it locks a table.";
const card = () => host.querySelector<HTMLElement>("[data-ask='blocked']");

describe("a chat that reported blocked", () => {
  it("says so over its field, what it needs whole, and that a message answers it", async () => {
    await body({ blocked: { summary: WHY } });
    expect(card()!.getAttribute("aria-label")).toBe("Blocked: it needs an answer to go on");
    const why = card()!.querySelector<HTMLElement>("[data-blocked-why]")!;
    expect(why.textContent).toContain("May I run the migration on staging?");
    expect(why.textContent).toContain("mcp__staging__run_migration");
    // Long, it scrolls in its place, by the keyboard too.
    expect(why.className).toContain("overflow-y-auto");
    expect(why.tabIndex).toBe(0);
    expect(card()!.textContent).toContain("It goes on when you send it a message");
  });

  it("names the agent it told, who may answer", async () => {
    await body({ blocked: { summary: WHY, to: "Batman" } });
    expect(card()!.textContent).toContain("It told Batman, who may answer. A message from you answers it too");
  });

  it("puts the keyboard in the message field", async () => {
    await body({ blocked: { summary: WHY } });
    const write = card()!.querySelector<HTMLButtonElement>("[data-write-answer]")!;
    // On the canvas its first press is its own, not the node's selection.
    expect(write.closest("[data-node-chrome]")).not.toBeNull();
    await act(async () => write.click());
    expect(document.activeElement).toBe(host.querySelector("[data-chat-field]"));
  });

  it("leaves the place to a real request, one card at a time", async () => {
    await body({ blocked: { summary: WHY }, approvals: [{ id: "a1", kind: "command", text: "pnpm test", cut: false, hidden: [] }] });
    expect(card()).toBeNull();
    expect(host.querySelectorAll("[data-ask]")).toHaveLength(1);
  });

  it("has the word and the edge its card has from afar, a request before it", async () => {
    const blocked = { summary: WHY };
    expect(chatWord(shownOf({ blocked }))).toEqual({ label: "Blocked", tone: "waiting" });
    expect(chatWord(shownOf({ blocked, phase: "running" })).label).toBe("Working");
    expect(chatWord(shownOf({ blocked, secrets: [{ id: "s", label: "Token", reason: "", status: "pending" }] })).label).toBe("Waiting");
    expect(chatWord(shownOf()).label).toBe("Ready");
    await draw(<ChatCard nodeId="a" header={<header />} shown={shownOf({ blocked })} actions={actionsOf()} />);
    expect(host.querySelector<HTMLElement>("[data-chat]")!.style.borderColor).toBe("var(--dp-wait)");
  });
});

describe("when it stands blocked", () => {
  let read: BlockedReport | undefined;
  function Probe({ payload, phase }: { payload: Pick<TerminalPayload, "lastReport" | "spawnedBy">; phase: ChatPhase }) {
    read = useBlockedReport(payload, phase);
    return null;
  }
  const at = async (phase: ChatPhase, status: "blocked" | "done" | "failed" = "blocked", spawnedBy?: string) => {
    await draw(<Probe payload={{ lastReport: { status, summary: WHY }, spawnedBy }} phase={phase} />);
    return read;
  };

  it("is from its report until it works again, or fails", async () => {
    expect(await at("idle")).toEqual({ summary: WHY });
    expect(await at("interrupted")).toEqual({ summary: WHY });
    for (const phase of ["queued", "running", "stopping", "failed"] as const) expect(await at(phase), phase).toBeUndefined();
    for (const status of ["done", "failed"] as const) expect(await at("idle", status), status).toBeUndefined();
  });

  it("names its parent while it is on the canvas", async () => {
    expect(await at("idle", "blocked", "p")).toEqual({ summary: WHY });
    nodesStore.setState({ nodes: { p: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Batman", agent: "claude", cwd: "C:/x", shell: "default", command: "" } } } });
    expect(await at("idle", "blocked", "p")).toEqual({ summary: WHY, to: "Batman" });
  });
});
