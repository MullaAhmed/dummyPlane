// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { CarrierView, HolderView } from "@/kanban/carrierState";
import type { KanbanCard } from "@/nodes/types";
import { AgentChip } from "./AgentChip";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "never" }, newElementWith: (e: object, fields: object) => ({ ...e, ...fields }) }));
// The hint's words stand beside what it names: the tooltip itself is the shell's.
vi.mock("@/shell/buttons", () => ({ Hint: ({ label, children }: { label: string; children: React.ReactNode }) => <span data-hint={label}>{children}</span> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const card = (extra: Partial<KanbanCard> = {}): KanbanCard => ({ id: "c1", title: "Login", notes: "", priority: "none", ...extra });

async function chip(props: { card: KanbanCard; carrier?: CarrierView; holder?: HolderView }) {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<AgentChip {...props} />));
  const hint = host.querySelector<HTMLElement>("[data-hint]");
  const read = { text: host.textContent, hint: hint?.dataset.hint, className: hint?.firstElementChild?.className ?? "", dot: host.querySelector<HTMLElement>("[data-status]")?.dataset.status };
  await act(async () => root.unmount());
  return read;
}

const robin = (mark: CarrierView["mark"], resets?: string): CarrierView => ({ id: "robin", name: "Robin", mark, ...(resets ? { resets } : {}) });

it("tints the chip of an agent at work and no other, and says any other state in a word beside its dot", async () => {
  const working = await chip({ card: card({ agent: "Robin" }), carrier: robin("working") });
  expect(working).toMatchObject({ hint: "Robin: working", dot: "working" });
  expect(working.className).toContain("bg-dp-accent-soft");
  const limit = await chip({ card: card({ agent: "Robin" }), carrier: robin("limit", "8:50pm") });
  // Short beside the name, whole in the hint.
  expect(limit).toMatchObject({ text: "Robin· limit until 8:50pm", hint: "Robin: usage limit until 8:50pm" });
  expect(limit.className).not.toContain("bg-dp-accent-soft");
  expect((await chip({ card: card({ agent: "Robin" }), carrier: robin("stopped") })).dot).toBe("stopped");
  expect((await chip({ card: card({ agent: "Robin" }), carrier: robin("waiting") })).className).toContain("bg-dp-wait/15");
});

it("says an agent closed with no report is on it no more, and claims nothing of a name no agent is known by", async () => {
  const closed = { text: "Robin· closed", hint: "Robin was closed with no report: nobody is on it", dot: "stopped" };
  // The same while its node is known and at the next launch, when the card alone remembers it.
  expect(await chip({ card: card({ agent: "Robin" }), carrier: robin("closed") })).toMatchObject(closed);
  expect(await chip({ card: card({ agent: "Robin", agentStatus: "gone" }) })).toMatchObject(closed);
  expect(await chip({ card: card({ agent: "lead" }) })).toMatchObject({ text: "lead", hint: "lead's card" });
});

it("names who holds a card no agent carries, and says how long nothing was heard once it is long", async () => {
  const held = (min: number, holder = "Batman"): HolderView => ({ holder, at: Date.now() - min * 60_000 });
  expect((await chip({ card: card(), holder: held(5) })).text).toBe("Batman");
  const quiet = await chip({ card: card(), holder: held(47) });
  expect(quiet).toMatchObject({ text: "Batman· no news for 47 min", hint: "Batman put it in progress, last touched 47 min ago. No agent's report moves it." });
  expect((await chip({ card: card(), holder: held(5, "") })).text).toBe("no news for 5 min");
  expect((await chip({ card: card() })).text).toBe("");
});
