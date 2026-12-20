import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { toastError } from "@/lib/errorToast";
import type { ThemeChoice } from "./theme";
import { appMessages } from "./messages";

/*
 * The colour of the text, chosen in Settings > Themes > Text: the app's and the terminals', each kept per palette. One
 * colour for both palettes would be lost on one of them (a navy that suits calm's cream is dark on expressive's black).
 *
 * What is kept is the colour as it was chosen. What is drawn is that colour fitted to the ground it stands on now
 * (src/theme/textInk.ts, terminalInk.ts), so a darker Dim or a more opaque pane gives it back. ground.ts writes it, as
 * it knows the ground.
 */

export const TEXT_COLOR_KEY = "ui.textColor";
/** Which text: the app's own, or what the terminals write. */
export type TextSlot = "app" | "terminal";
/** A colour per palette, `#RRGGBB`; none is the theme's own. */
export type PaletteColors = Partial<Record<ThemeChoice, string>>;
export type TextColors = Record<TextSlot, PaletteColors>;

const PALETTE_IDS: readonly ThemeChoice[] = ["calm", "expressive"];
const HEX = /^#[0-9A-F]{6}$/i;
/** How long after the last colour a picker sends the choice is saved: its drag sends one a frame. */
export const SAVE_AFTER_MS = 400;

export const NO_TEXT_COLORS: TextColors = { app: {}, terminal: {} };

/** Anything that is no colour reads as the theme's own, one by one. */
export function readTextColors(raw: unknown): TextColors {
  const slot = (name: TextSlot): PaletteColors => {
    const saved = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[name] : null;
    if (typeof saved !== "object" || saved === null) return {};
    const colors: PaletteColors = {};
    for (const palette of PALETTE_IDS) {
      const color = (saved as Record<string, unknown>)[palette];
      if (typeof color === "string" && HEX.test(color)) colors[palette] = color.toUpperCase();
    }
    return colors;
  };
  return { app: slot("app"), terminal: slot("terminal") };
}

export const textColorStore = createStore<TextColors>()(() => NO_TEXT_COLORS);

/** The colour chosen for a text in a palette, or null for the theme's own. */
export const useTextColor = (slot: TextSlot, palette: ThemeChoice): string | null => useStore(textColorStore, (state) => state[slot][palette] ?? null);

/** At boot, before the ground is read: its first-paint mirror carries the text. Unreadable settings keep the theme's own. */
export async function loadTextColors() {
  try {
    textColorStore.setState(readTextColors(await getSetting<unknown>(TEXT_COLOR_KEY)));
  } catch (error) {
    console.warn(`text color settings: ${String(error)}`);
  }
}

let pending: ReturnType<typeof setTimeout> | undefined;

async function save() {
  clearTimeout(pending);
  const { app, terminal } = textColorStore.getState();
  await setSetting(TEXT_COLOR_KEY, { app, terminal }).catch((error: unknown) => {
    toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow });
  });
}

function apply(slot: TextSlot, palette: ThemeChoice, color: string | null) {
  const colors = { ...textColorStore.getState()[slot] };
  if (color === null) delete colors[palette];
  else colors[palette] = color.toUpperCase();
  textColorStore.setState({ [slot]: colors });
}

/** A colour picked, or the theme's own back (null): drawn and saved at once. */
export async function setTextColor(slot: TextSlot, palette: ThemeChoice, color: string | null) {
  apply(slot, palette, color);
  await save();
}

/** A colour on its way, while the colour picker is dragged: drawn at once, saved when it has come to rest. */
export function previewTextColor(slot: TextSlot, palette: ThemeChoice, color: string) {
  apply(slot, palette, color);
  clearTimeout(pending);
  pending = setTimeout(() => void save(), SAVE_AFTER_MS);
}
