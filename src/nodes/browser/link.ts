/**
 * A browser node goes with its chat's card: closed with it, and back with it by the card's Undo, whatever closed it.
 * Marked as gone with its chat, as a quick note that left with its host is (`@/nodes/note/link`). Closing the node
 * itself closes no chat and no tab.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodeKindOf } from "@/canvas/nodeElement";
import type { NodeRecord } from "@/store/nodes";

const MARK = "leftWithChat";

/** The chat of a browser node's element; null for any other element. */
export function chatOfBrowser(element: ExcalidrawElement, nodes: Readonly<Record<string, NodeRecord>>): string | null {
  if (nodeKindOf(element) !== "browser") return null;
  const record = nodes[element.id];
  return record?.kind === "browser" ? record.payload.chatId : null;
}

/** The browser nodes standing on the canvas whose chat is one of `going`. */
export function browsersLeavingWith(elements: readonly ExcalidrawElement[], going: ReadonlySet<string>, nodes: Readonly<Record<string, NodeRecord>>): string[] {
  return elements.filter((e) => !e.isDeleted && !going.has(e.id) && going.has(chatOfBrowser(e, nodes) ?? "")).map((e) => e.id);
}

const random = () => Math.floor(Math.random() * 2 ** 31);
const touched = <T extends ExcalidrawElement>(element: T, fields: Partial<ExcalidrawElement>): T =>
  ({ ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() }) as T;

/** `elements` with the browser nodes `ids` gone, each marked with the chat it left with. */
export function withBrowsersLeft<T extends ExcalidrawElement>(elements: readonly T[], ids: ReadonlySet<string>, nodes: Readonly<Record<string, NodeRecord>>): readonly T[] {
  if (ids.size === 0) return elements;
  return elements.map((e) => (ids.has(e.id) ? touched(e, { isDeleted: true, customData: { ...e.customData, [MARK]: chatOfBrowser(e, nodes) } }) : e));
}

/** `elements` with every browser node that left with a chat now back beside it, its mark gone; the array itself when none did. */
export function withBrowsersRevived<T extends ExcalidrawElement>(elements: readonly T[]): readonly T[] {
  // Asked at every change of the scene: most hold no browser that left.
  if (!elements.some((e) => e.isDeleted && e.customData?.[MARK])) return elements;
  const live = new Set(elements.filter((e) => !e.isDeleted).map((e) => e.id));
  const back = (e: T) => e.isDeleted && live.has((e.customData?.[MARK] as string | undefined) ?? "");
  if (!elements.some(back)) return elements;
  return elements.map((e) => {
    if (!back(e)) return e;
    const { [MARK]: _chat, ...customData } = e.customData ?? {};
    return touched(e, { isDeleted: false, customData });
  });
}
