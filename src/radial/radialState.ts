import { createStore, useStore } from "zustand";
import type { CommandContext } from "@/commands/command";
import type { Point } from "@/agents/terminals";
import type { RingKind, RingSlot } from "./rings";

/**
 * An open arc, a level of the dial: its entries (More's commands, Arrange's layouts, Other agent's agents) as they
 * stood when it opened, in the place of the ring's chips. The hub is Back.
 */
export interface OpenArc {
  /** The ring's wedge it hangs from, pointed while it is open: More for the layouts of More's Arrange too. */
  slot: number;
  /** Its entries, read as it opened (the agents found, the saved layout), and the context they run in: their wedge's. */
  slots: readonly RingSlot[];
  context: CommandContext;
  /** Its wedge's full name: the level's, for the hub and for assistive technology. */
  label: string;
  /** The level it took the place of and that level's place it opened from (More's level, at Arrange); none for a ring's wedge's. */
  parent?: { arc: OpenArc; item: number } | null;
  /**
   * Opened by the pointer (a click, a slide released on its chip, a slide's rest), its places came under the pointer: where
   * it stood. It points at nothing and a click or a release there chooses nothing until the pointer moves away from it.
   */
  under?: Point | null;
  /**
   * Opened (or turned to a page) by a held slide's rest: the place under the pointer then. It does not open or turn by rest
   * again until the pointer has pointed at another place: a rest opens once.
   */
  rested?: number | null;
  /** The page shown, from 0, when it holds more than the dial's places. */
  page?: number;
}

export interface RadialOpen {
  /** Where the right button went down, in the window. */
  client: Point;
  /** The ring's center: the click point moved off the window's edges. */
  center: Point;
  kind: RingKind;
  context: CommandContext;
  /** The right button is still down. */
  pressed: boolean;
  /** It moved more than 6 px: its release runs the slot it points at. */
  sliding: boolean;
  /** The slot pointed at: by the pointer's place on the wheel, the slide, or the arrows. */
  hovered: number | null;
  /** The keyboard turns the wheel (the arrows): the wedges move at once, never eased. The pointer's next move clears it. */
  keyboard?: boolean;
  /** The level open, in the place of the ring's chips: More's, or another wedge's (Arrange, Other agent). */
  arc?: OpenArc | null;
  /** The place of the level pointed at, by the pointer, the slide or the arrows (a place of the dial, an empty one never). */
  item?: number | null;
  /** The keyboard opened the arc: it was there at once, and stays unanimated when the pointer moves on. */
  arcInstant?: boolean;
}

export const radialStore = createStore<{ ring: RadialOpen | null }>()(() => ({ ring: null }));

export function openRadial(ring: RadialOpen) {
  radialStore.setState({ ring });
}

export function closeRadial() {
  radialStore.setState({ ring: null });
}

export function updateRadial(patch: Partial<RadialOpen>) {
  const { ring } = radialStore.getState();
  if (ring) radialStore.setState({ ring: { ...ring, ...patch } });
}

export function useRadial<T>(selector: (state: { ring: RadialOpen | null }) => T): T {
  return useStore(radialStore, selector);
}
