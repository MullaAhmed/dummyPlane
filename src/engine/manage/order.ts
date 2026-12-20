import type { Change } from "./change";
import type { ListChat } from "./chat";

export type Shelf = "pinned" | "active" | "settled" | "snoozed";

export interface Step {
  id: string;
  change: Change;
}

/** By the keys given by hand, then the newest; a group's members stand together. */
export function sortPinned(_chats: readonly ListChat[]): ListChat[] {
  throw new Error("sortPinned is not written yet");
}

/** New and reopened chats above the arranged ones; `byReturn`: the one that finished last on top. */
export function sortActive(_chats: readonly ListChat[], _byReturn?: boolean): ListChat[] {
  throw new Error("sortActive is not written yet");
}

export function sortSettled(_chats: readonly ListChat[]): ListChat[] {
  throw new Error("sortSettled is not written yet");
}

/** The one the person wrote in last, first. */
export function sortByLastMessage(_chats: readonly ListChat[]): ListChat[] {
  throw new Error("sortByLastMessage is not written yet");
}

/** The changes a drag and drop makes; none when nothing moves. */
export function planDrop(_drop: {
  shelves: Readonly<Record<Shelf, readonly ListChat[]>>;
  /** One chat, or a group's members. */
  moved: readonly string[];
  to: Exclude<Shelf, "snoozed">;
  /** Where among the chats of `to` that are not moved. */
  at: number;
  now: Date;
  byReturn?: boolean;
}): Step[] {
  throw new Error("planDrop is not written yet");
}
