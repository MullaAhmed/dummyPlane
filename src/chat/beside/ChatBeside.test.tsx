// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { FileDiff, Globe } from "lucide-react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@excalidraw/excalidraw", () => ({}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { ChatView } from "../ChatView";
import { chatViewStore } from "../chatViewStore";
import { actionsOf, shownOf } from "../testShape";
import { besideStore, openBeside, toggleBeside } from "./besideStore";
import { BesideButtons, ChatBeside, PaneHead, useOpenPane } from "./ChatBeside";
import type { Pane } from "./panes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const panes: Pane[] = [
  {
    id: "changes",
    icon: FileDiff,
    Body: ({ nodeId }) => (
      <>
        <PaneHead id="changes" aside="2 files" />
        <button type="button">{`line of ${nodeId}`}</button>
        <input aria-label="note" />
      </>
    ),
  },
  { id: "browser", icon: Globe, Body: () => <PaneHead id="browser" /> },
];

function Shown({ nodeId }: { nodeId: string }) {
  const pane = useOpenPane(panes);
  return (
    <TooltipProvider>
      <ChatView
        agent="claude"
        state={{ dot: "done", label: "Ready" }}
        shown={shownOf({ name: "Quill" })}
        actions={actionsOf()}
        details={{ steps: [{ title: "Read the code", state: "fait" }] }}
        onShowOnCanvas={vi.fn()}
        tools={<BesideButtons panes={panes} />}
        beside={pane && <ChatBeside nodeId={nodeId} pane={pane} />}
        under={<p data-under="">dock</p>}
      />
    </TooltipProvider>
  );
}

let root: Root;
let host: HTMLDivElement;
const draw = (nodeId = "quill") => act(async () => root.render(<Shown nodeId={nodeId} />));
const button = (id: string) => host.querySelector<HTMLElement>(`[data-beside-button="${id}"]`)!;
const open = () => host.querySelector<HTMLElement>("[data-beside]")?.dataset.beside ?? null;

beforeEach(async () => {
  besideStore.setState({ pane: null, turn: null });
  chatViewStore.setState({ open: false, nodeId: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await draw();
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("opens one thing at a time beside the chat, in the details' place, and its own button closes it", async () => {
  expect(open()).toBeNull();
  expect(host.querySelector('aside[aria-label="Details"]')).not.toBeNull();
  await act(async () => button("changes").click());
  expect(open()).toBe("changes");
  expect(button("changes").getAttribute("aria-expanded")).toBe("true");
  expect(host.querySelector('aside[aria-label="Details"]')).toBeNull();
  await act(async () => button("browser").click());
  expect(open()).toBe("browser");
  expect(host.querySelectorAll("[data-beside]")).toHaveLength(1);
  await act(async () => button("browser").click());
  expect(open()).toBeNull();
  expect(host.querySelector("[data-under]")).not.toBeNull();
});

it("keeps the conversation and what is being written in place while something stands beside it", async () => {
  const field = host.querySelector("[data-chat-field]");
  expect(field).not.toBeNull();
  await act(async () => button("changes").click());
  expect(host.querySelector("[data-chat-field]")).toBe(field);
});

it("stays open from one chat to the next, on the new chat", async () => {
  await act(async () => button("changes").click());
  await draw("wren");
  expect(host.querySelector("[data-beside]")!.textContent).toContain("line of wren");
});

it("closes on Escape with the keyboard back on its button, never from a field in it", async () => {
  await act(async () => button("changes").click());
  const pane = () => host.querySelector("[data-beside]")!;
  const escape = (on: Element) => act(async () => void on.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await escape(pane().querySelector("input")!);
  expect(open()).toBe("changes");
  await escape([...pane().querySelectorAll("button")].find((b) => b.textContent === "line of quill")!);
  expect(open()).toBeNull();
  expect(document.activeElement).toBe(button("changes"));
});

it("is opened on a chat and a turn from elsewhere; its button then asks for everything", async () => {
  await act(async () => openBeside("wren", "changes", 4));
  expect(chatViewStore.getState()).toMatchObject({ open: true, nodeId: "wren" });
  expect(besideStore.getState()).toEqual({ pane: "changes", turn: 4 });
  await act(async () => {
    toggleBeside("changes");
    toggleBeside("changes");
  });
  expect(besideStore.getState()).toEqual({ pane: "changes", turn: null });
});
