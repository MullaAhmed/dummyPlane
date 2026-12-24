import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { FLOAT_INSET } from "@/shell/layout";
import { useSplitSize } from "@/lib/split";

export type SideTab = "notes" | "steps" | "board";
const TABS: readonly SideTab[] = ["notes", "steps", "board"];

/** The panel beside the conversation: one choice for every chat, kept over a start. Its width is with the other columns' (`@/lib/split`). */
interface SideState {
  open: boolean;
  tab: SideTab;
}

const KEY = "dp.chat.side";

function kept(): SideState {
  try {
    const read = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SideState> | null;
    return { open: read?.open === true, tab: TABS.find((tab) => tab === read?.tab) ?? "notes" };
  } catch {
    return { open: false, tab: "notes" };
  }
}

export const sideStore = createStore<SideState>()(kept);
sideStore.subscribe(({ open, tab }) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ open, tab }));
  } catch {
    // No storage: it holds until the app ends.
  }
});

export const SIDE_SPLIT = "chat-around";
export const SIDE_WIDTH = 336;
export const SIDE_MIN = 260;

export interface Side {
  /** The tab on screen, or null while the panel is closed or gave way. */
  tab: SideTab | null;
  /** Opens the panel on `tab`, or closes it when that is what it shows. */
  toggle: (tab: SideTab) => void;
  show: (tab: SideTab) => void;
  close: () => void;
}

/**
 * The panel as it stands in `room` (px, what it and the conversation share): it gives way where the conversation would
 * keep less than `least`, and is back with the room. Asked for there all the same, it shows until it is closed.
 */
export function useSide(room: number, least: number): Side {
  const { open, tab } = useStore(sideStore);
  const squeezed = room - (useSplitSize(SIDE_SPLIT) ?? SIDE_WIDTH) - FLOAT_INSET < least;
  const [forced, setForced] = useState(false);
  useEffect(() => {
    if (!squeezed) setForced(false);
  }, [squeezed]);
  const shown = open && (!squeezed || forced) ? tab : null;
  const show = (next: SideTab) => {
    sideStore.setState({ open: true, tab: next });
    setForced(squeezed);
  };
  const close = () => sideStore.setState({ open: false });
  return { tab: shown, show, close, toggle: (next) => (shown === next ? close() : show(next)) };
}
