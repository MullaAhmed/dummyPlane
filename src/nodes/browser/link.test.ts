import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

vi.mock("@excalidraw/excalidraw", () => ({}));

import { createNodeElement, fromStoredKind, isDummyPlaneLink } from "@/canvas/nodeElement";
import { readBrowserPayload } from "@/nodes/types";
import type { NodeRecord } from "@/store/nodes";
import { browsersLeavingWith, chatOfBrowser, withBrowsersLeft, withBrowsersRevived } from "./link";

const element = (kind: "terminal" | "browser", id: string): ExcalidrawElement => ({ ...createNodeElement(kind, { x: 0, y: 0 }), id });
const nodes: Record<string, NodeRecord> = {
  web: { workspaceId: "w", kind: "browser", payload: { chatId: "quill" } },
  other: { workspaceId: "w", kind: "browser", payload: { chatId: "wren" } },
};
const scene = () => [element("terminal", "quill"), element("terminal", "wren"), element("browser", "web"), element("browser", "other")];
const live = (elements: readonly ExcalidrawElement[]) => elements.filter((e) => !e.isDeleted).map((e) => e.id);
const without = (elements: readonly ExcalidrawElement[], id: string) => elements.map((e) => (e.id === id ? { ...e, isDeleted: true } : e));

describe("a browser node", () => {
  it("is a kind the app stores and embeds, with the chat it belongs to", () => {
    expect(fromStoredKind("browser")).toBe("browser");
    expect(isDummyPlaneLink("dummyplane://browser/abc")).toBe(true);
    expect(readBrowserPayload({ chatId: "quill", title: "Docs" })).toEqual({ chatId: "quill", title: "Docs" });
    expect(readBrowserPayload({ chatId: "quill", title: 4 })).toEqual({ chatId: "quill" });
    expect(readBrowserPayload({ title: "Docs" })).toBeNull();
    expect(chatOfBrowser(element("browser", "web"), nodes)).toBe("quill");
    expect(chatOfBrowser(element("terminal", "quill"), nodes)).toBeNull();
  });

  it("leaves with its chat's card, that one alone, and comes back with it", () => {
    const closed = without(scene(), "quill");
    const leaving = new Set(browsersLeavingWith(closed, new Set(["quill"]), nodes));
    expect([...leaving]).toEqual(["web"]);
    const left = withBrowsersLeft(closed, leaving, nodes);
    expect(live(left)).toEqual(["wren", "other"]);
    // The chat still gone: it stays gone.
    expect(withBrowsersRevived(left)).toBe(left);
    const undone = left.map((e) => (e.id === "quill" ? { ...e, isDeleted: false } : e));
    const back = withBrowsersRevived(undone);
    expect(live(back)).toEqual(["quill", "wren", "web", "other"]);
    expect(back.find((e) => e.id === "web")!.customData).toEqual({ kind: "browser" });
  });

  it("closed by itself closes nothing, and no undo of a chat brings it back", () => {
    const closed = without(scene(), "web");
    expect(browsersLeavingWith(closed, new Set(["web"]), nodes)).toEqual([]);
    expect(withBrowsersRevived(closed)).toBe(closed);
  });
});
