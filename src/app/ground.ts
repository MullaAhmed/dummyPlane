import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { importBackground, readBackground, removeBackground } from "@/ipc/background";
import { toastError } from "@/lib/errorToast";
import { pictureEnds, READ_BLUR } from "./pictureEnds";
import {
  clampFrost,
  clampOpacity,
  clampTerminalOpacity,
  DEFAULT_GLASS_FROST,
  DEFAULT_GLASS_OPACITY,
  DEFAULT_TERMINAL_OPACITY,
  dimFor,
  GLASS_FROST_MAX,
  GLASS_OPACITY_MAX,
  GLASS_OPACITY_MIN,
  GLASS_VARS,
  mirroredLook,
  PAGE_VARS,
  pageOpacity,
  paletteLook,
  type GlassVar,
  type PageVar,
  type PictureEnds,
  TERMINAL_OPACITY_MAX,
  TERMINAL_OPACITY_MIN,
  TERMINAL_OPACITY_VAR,
  terminalOpacityFor,
} from "@/theme/glass";
import type { TerminalGround, TerminalGroundFeed } from "@/theme/terminalInk";
import { appInk, TEXT_VARS, type AppInk } from "@/theme/textInk";
import { textColorStore } from "./textColor";
import type { ThemeChoice } from "./theme";
import { appMessages } from "./messages";

/*
 * The background, the same in every theme (a theme is colours only): what shows behind the canvas and under the
 * frosted panes. Plain by default, the palette's canvas and its dots; else one of the built-in pictures (CSS gradients,
 * `--dp-ground-<id>` in tokens.css, chosen by `data-ground` on <html>) or the user's own image, under a scrim of the
 * canvas color (Dim) and a blur (Blur). The panes over it take two more choices, Frost (their blur) and Opacity (their
 * tint), and the terminals' bodies a third, Terminal opacity, which src/theme/glass.ts turns into tokens.
 *
 * The image never travels as a path or a data URL: Rust copies the chosen file into the app's data folder
 * (src-tauri/src/commands/background.rs) and names it; the settings keep that bare name, and the page reads the bytes
 * back and shows them from a `blob:` URL (the CSP allows no other way). An image that cannot be read gives way to
 * the default ground, with a warning in the console only.
 */

/** The built-in pictures, in the order Settings › Background shows them, after Plain. */
export const BUILT_IN_GROUNDS = ["aurora", "dusk", "tide", "graphite"] as const;
export type BuiltInGround = (typeof BUILT_IN_GROUNDS)[number];
/** Each one's lightest and darkest colour (tokens.css, --dp-ground-<id>; ground.test.ts reads them there): what a field's edge is worked out over. */
export const BUILT_IN_ENDS: Record<BuiltInGround, PictureEnds> = {
  aurora: { light: "#2F6F7E", dark: "#0E1016" },
  dusk: { light: "#B4693F", dark: "#140F18" },
  tide: { light: "#1E7A78", dark: "#0C1620" },
  graphite: { light: "#3A3E48", dark: "#121418" },
};
/** The palette's canvas and its dots, no picture. */
export const PLAIN_GROUND = "plain";
export type GroundId = typeof PLAIN_GROUND | BuiltInGround | "image";

export const GROUND_KEY = "ui.ground";
export const DEFAULT_GROUND: GroundId = PLAIN_GROUND;
/**
 * The settings' version, saved with them: a ground saved before (the Glass palette's own, when themes were three) has
 * none, and its picture stands only for who chose Glass (readGround).
 */
export const GROUND_VERSION = 2;

/**
 * Dim: how much of the canvas color covers the picture, from 0 to 1. Each palette has its floor (glass.ts: Expressive's
 * is this one, Calm's higher), which keeps every text role at 4.5:1 and every mark at 3:1 on a pane over the worst
 * picture (legibility.test.ts composes it): the picture is never drawn under it.
 */
export const GROUND_DIM_MIN = 0.45;
export const GROUND_DIM_MAX = 0.85;
export const DEFAULT_DIM = 0.45;
/** Blur: how much the picture itself is softened, in CSS pixels. */
export const GROUND_BLUR_MAX = 40;
export const DEFAULT_BLUR = 0;
/**
 * Frost, in px, Opacity, 0.55 to 1, and the terminal's own opacity, 0.50 to 1 (Calm's terminals never under 0.85): the
 * panes' blur and tint and how much a terminal's body lets through (src/theme/glass.ts holds the ranges and what they
 * become).
 */
export const GROUND_FROST_MAX = GLASS_FROST_MAX;
export const GROUND_OPACITY_MIN = GLASS_OPACITY_MIN;
export const GROUND_OPACITY_MAX = GLASS_OPACITY_MAX;
export const GROUND_TERMINAL_OPACITY_MIN = TERMINAL_OPACITY_MIN;
export const GROUND_TERMINAL_OPACITY_MAX = TERMINAL_OPACITY_MAX;
export const DEFAULT_FROST = DEFAULT_GLASS_FROST;
export const DEFAULT_OPACITY = DEFAULT_GLASS_OPACITY;
export const DEFAULT_TERMINAL_OPACITY_SETTING = DEFAULT_TERMINAL_OPACITY;

export interface GroundSettings {
  /** What the background shows: plain, a built-in picture, or the user's image. */
  id: GroundId;
  /** The user's image, by the bare name Rust gave it; kept while another ground shows, so the image can be chosen again. */
  file: string | null;
  dim: number;
  blur: number;
  /** The panes' blur, in px; 0 draws none. */
  frost: number;
  /** The panes' tint, as an alpha. */
  opacity: number;
  /** The alpha of a terminal's body, 0.5 to 1: what it lets of the picture through is the rest. */
  terminalOpacity: number;
}

export const DEFAULT_GROUND_SETTINGS: GroundSettings = { id: DEFAULT_GROUND, file: null, dim: DEFAULT_DIM, blur: DEFAULT_BLUR, frost: DEFAULT_FROST, opacity: DEFAULT_OPACITY, terminalOpacity: DEFAULT_TERMINAL_OPACITY_SETTING };

function isBuiltIn(value: unknown): value is BuiltInGround {
  return (BUILT_IN_GROUNDS as readonly unknown[]).includes(value);
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/**
 * Anything unreadable (missing, corrupted, out of range) reads as the default, field by field. A ground saved before
 * this version (no `v`) was the Glass palette's: its picture stands for who chose Glass (`wasGlass`), and anyone else
 * saw a plain canvas, which they keep; nothing saved means plain, but the picture Glass showed for who chose it.
 */
export function readGround(raw: unknown, wasGlass = false): GroundSettings {
  if (typeof raw !== "object" || raw === null) return wasGlass ? { ...DEFAULT_GROUND_SETTINGS, id: BUILT_IN_GROUNDS[0] } : DEFAULT_GROUND_SETTINGS;
  const value = raw as Record<string, unknown>;
  const file = typeof value.file === "string" && value.file.length > 0 ? value.file : null;
  const saved: GroundId = value.id === PLAIN_GROUND || isBuiltIn(value.id) ? value.id : value.id === "image" && file ? "image" : DEFAULT_GROUND;
  const legacy = value.v !== GROUND_VERSION;
  // Glass's own ground drew aurora when what it saved did not read.
  const id: GroundId = !legacy ? saved : !wasGlass ? PLAIN_GROUND : saved === PLAIN_GROUND ? BUILT_IN_GROUNDS[0] : saved;
  return {
    id,
    file,
    dim: clamp(value.dim, GROUND_DIM_MIN, GROUND_DIM_MAX, DEFAULT_DIM),
    blur: clamp(value.blur, 0, GROUND_BLUR_MAX, DEFAULT_BLUR),
    // Settings saved before these existed read the defaults.
    frost: clampFrost(typeof value.frost === "number" ? value.frost : DEFAULT_FROST),
    opacity: clampOpacity(typeof value.opacity === "number" ? value.opacity : DEFAULT_OPACITY),
    terminalOpacity: clampTerminalOpacity(typeof value.terminalOpacity === "number" ? value.terminalOpacity : DEFAULT_TERMINAL_OPACITY_SETTING),
  };
}

interface GroundState {
  settings: GroundSettings;
  /** The user's image as a `blob:` URL, once read; null before, and when it could not be. */
  imageUrl: string | null;
  /** The lightest and the darkest place of the user's image, and which image they were read in; null before, and when they could not be. */
  ends: (PictureEnds & { file: string }) | null;
  /**
   * The image that could not be read this session: the default ground shows in its place, and the settings keep its
   * name, so the next start tries it again and a save meanwhile never forgets the copy (which Remove still deletes).
   */
  failed: string | null;
}

export const groundStore = createStore<GroundState>()(() => ({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null, ends: null, failed: null }));

export function useGround(): GroundState {
  return useStore(groundStore);
}

/** The palette on the root (theme.ts writes it before the ground's listener runs). */
function paletteOf(root: HTMLElement): ThemeChoice {
  return root.dataset.palette === "calm" ? "calm" : "expressive";
}

/** What the background draws: the image that could not be read gives way to the default. */
function shownIn({ settings, failed }: GroundState): GroundId {
  return settings.id === "image" && failed !== null && failed === settings.file ? DEFAULT_GROUND : settings.id;
}

/** The background drawn now, whatever was chosen: a picture that could not be read is not. */
export function shownGround(): GroundId {
  return shownIn(groundStore.getState());
}

/** The ends of the picture drawn: a built-in's own, the user's once read and as long as it is seen blurred (its own Blur and the panes' Frost); null for none known, and the edge is held over the worst there is. */
function endsIn(state: GroundState): PictureEnds | null {
  const id = shownIn(state);
  if (isBuiltIn(id)) return BUILT_IN_ENDS[id];
  const { file, blur, frost } = state.settings;
  return id === "image" && state.ends?.file === file && Math.hypot(blur, frost) >= READ_BLUR ? state.ends : null;
}

/**
 * What a terminal's colours are held to (src/theme/terminalInk.ts): the Terminal opacity and the Dim the user set (held
 * to the palette's floors there), whether the background drawn is plain, and the colour chosen for the text.
 */
export function terminalGround(): TerminalGround {
  const state = groundStore.getState();
  return { opacity: state.settings.terminalOpacity, dim: state.settings.dim, plain: shownIn(state) === PLAIN_GROUND, text: textColorStore.getState().terminal };
}

/** The same, with a way to hear of a change: the terminals' follower reads it (src/nodes/terminal/terminalTheme.ts). */
export const terminalGroundFeed: TerminalGroundFeed = {
  read: terminalGround,
  subscribe: (listener) => {
    const stops = [groundStore.subscribe(listener), textColorStore.subscribe(listener)];
    return () => stops.forEach((stop) => stop());
  },
};

/** The same, for a component (a subagent's transcript is a terminal's body): it draws again only when one of them changes. */
export function useTerminalGround(): TerminalGround {
  const opacity = useStore(groundStore, (state) => state.settings.terminalOpacity);
  const dim = useStore(groundStore, (state) => state.settings.dim);
  const plain = useStore(groundStore, (state) => shownIn(state) === PLAIN_GROUND);
  const text = useStore(textColorStore, (state) => state.terminal);
  return useMemo(() => ({ opacity, dim, plain, text }), [opacity, dim, plain, text]);
}

/** The panes' look in a palette, and a page's, whose opacity is its own (glass.ts, pageOpacity). */
function looksFor(palette: ThemeChoice, { frost, opacity, dim }: GroundSettings, plain: boolean, ends: PictureEnds | null = endsIn(groundStore.getState())) {
  return { panes: paletteLook(palette, frost, opacity, plain, dim, ends), page: paletteLook(palette, frost, pageOpacity(opacity), plain, dim, ends) };
}

/** The app's text in the colour chosen for this palette, fitted to the panes and the pages as they are now, one colour for both; null for the theme's own. */
function inkFor(palette: ThemeChoice, settings: GroundSettings, plain: boolean, chosen = textColorStore.getState().app[palette]): AppInk | null {
  if (!chosen) return null;
  const { panes, page } = looksFor(palette, settings, plain);
  const both = (kind: "plain" | "hovered" | "selected") => [...panes.grounds[kind], ...page.grounds[kind]];
  return appInk(palette, chosen, { opacity: panes.opacity, grounds: { plain: both("plain"), hovered: both("hovered"), selected: both("selected") } });
}

/** The same, for Settings, which says when the colour chosen was moved to be read. */
export function useAppInk(palette: ThemeChoice): AppInk | null {
  const settings = useStore(groundStore, (state) => state.settings);
  const plain = useStore(groundStore, (state) => shownIn(state) === PLAIN_GROUND);
  const chosen = useStore(textColorStore, (state) => state.app[palette]);
  return useMemo(() => inkFor(palette, settings, plain, chosen), [palette, settings, plain, chosen]);
}

/**
 * What public/first-paint.js reads before the first paint: the version, the palette it was worked out for, the
 * ground's id, its scrim and blur, the panes' frost and opacity, the terminals' opacity, and the inks and tints those
 * make in that palette over that ground (glass.ts), with the text's chosen colour over them (textInk.ts), so a pane is as
 * legible on the first frame as on the next. Never the image. The first paint holds the Dim and the terminals' opacity to
 * the palette's floors itself.
 */
function mirror() {
  const { settings } = groundStore.getState();
  const { id, dim, blur, frost, opacity, terminalOpacity } = settings;
  const palette = paletteOf(document.documentElement);
  const plain = id === PLAIN_GROUND;
  const look = { ...mirroredLook(looksFor(palette, settings, plain).panes), ...inkFor(palette, settings, plain)?.vars };
  try {
    localStorage.setItem("dp.ground", JSON.stringify({ v: GROUND_VERSION, palette, id, dim, blur, frost, opacity, terminalOpacity, look }));
  } catch {
    // No storage: the next start paints the default ground until the settings are read.
  }
}

/**
 * The panes' tokens on the root, and the pages' (`--dp-page-*`): the frost, the opacity and what keeps text legible at it in this palette over this
 * ground (glass.ts: nothing lifted on a plain one), the text in the colour chosen for it, if one is, over them, and the
 * terminal body's own opacity (a number, which the terminal reads), held to the palette's floor.
 */
function applyGlass(root: HTMLElement, settings: GroundSettings, plain: boolean) {
  const palette = paletteOf(root);
  const { panes, page } = looksFor(palette, settings, plain);
  for (const name of GLASS_VARS) root.style.setProperty(name, panes.vars[name]);
  const ink = inkFor(palette, settings, plain);
  for (const [name, from] of Object.entries(PAGE_VARS) as [PageVar, GlassVar][]) root.style.setProperty(name, ink?.vars[from as keyof typeof ink.vars] ?? page.vars[from]);
  for (const name of TEXT_VARS) {
    if (ink) root.style.setProperty(name, ink.vars[name]);
    // The theme's own: tokens.css writes it, but for the quieter roles, which the panes' look has just written.
    else if (!GLASS_VARS.includes(name as GlassVar)) root.style.removeProperty(name);
  }
  root.style.setProperty(TERMINAL_OPACITY_VAR, String(terminalOpacityFor(palette, settings.terminalOpacity)));
}

/** The ground on the root element: its id (`data-ground`), its scrim and blur, the panes' glass, and the user's image once read. */
export function applyGround(root: HTMLElement = document.documentElement) {
  const { settings, imageUrl } = groundStore.getState();
  const shown = shownGround();
  root.dataset.ground = shown;
  root.style.setProperty("--dp-ground-dim", String(dimFor(paletteOf(root), settings.dim)));
  root.style.setProperty("--dp-ground-blur", `${settings.blur}px`);
  applyGlass(root, settings, shown === PLAIN_GROUND);
  if (settings.id === "image" && imageUrl) root.style.setProperty("--dp-ground-image", `url("${imageUrl}")`);
  else root.style.removeProperty("--dp-ground-image");
}

function setImageUrl(url: string | null) {
  const before = groundStore.getState().imageUrl;
  if (before && before !== url) URL.revokeObjectURL(before);
  groundStore.setState({ imageUrl: url });
}

// Each read is numbered: only the last one asked for is shown, whatever order they come back in.
let reading = 0;
let shown: string | null = null;

/** Reads the user's image and shows it; one that cannot be read gives way to the default ground, said in the console. */
async function showImage(file: string) {
  if (shown === file && groundStore.getState().imageUrl) return;
  const mine = ++reading;
  try {
    const image = await readBackground(file);
    if (mine !== reading) return;
    shown = file;
    groundStore.setState({ failed: null });
    const picture = new Blob([image.bytes as BlobPart], { type: image.mime });
    setImageUrl(URL.createObjectURL(picture));
    const ends = await pictureEnds(picture);
    if (mine !== reading || !ends) return;
    groundStore.setState({ ends: { ...ends, file } });
    // The next start paints the edge worked out for this picture.
    mirror();
  } catch (error) {
    if (mine !== reading) return;
    console.warn(`ground: the background image ${file} could not be read, the default ground shows instead: ${String(error)}`);
    shown = null;
    setImageUrl(null);
    groundStore.setState({ failed: file });
  }
}

/** Reads the image only while it is the ground: a plain background or a built-in never pays for it. */
function showImageIfDrawn() {
  const { settings } = groundStore.getState();
  if (settings.id === "image" && settings.file) void showImage(settings.file);
}

/** At startup, before the first render: keeps the root in step with the store and the palette. */
export function startGround(watchPalette: (listener: () => void) => () => void) {
  groundStore.subscribe(() => applyGround());
  // The text's colour is drawn with the panes' inks, and painted before the next start as they are.
  textColorStore.subscribe(() => {
    applyGround();
    mirror();
  });
  // A palette's change moves the glass too: its own pane, inks and floors.
  watchPalette(() => {
    applyGround();
    mirror();
  });
  applyGround();
}

/**
 * At boot. Unreadable or unreachable settings keep the defaults, silently. A ground saved before this version, or
 * none for who chose Glass, is saved again as it now reads, so a later change of theme keeps it.
 */
export async function loadGroundSettings(wasGlass = false) {
  try {
    const raw = await getSetting<unknown>(GROUND_KEY);
    groundStore.setState({ settings: readGround(raw, wasGlass) });
    mirror();
    showImageIfDrawn();
    const legacy = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).v !== GROUND_VERSION : wasGlass;
    if (legacy) await setSetting(GROUND_KEY, saved()).catch((error: unknown) => console.warn(`ground settings: ${String(error)}`));
  } catch (error) {
    console.warn(`ground settings: ${String(error)}`);
  }
}

/** The settings as they are saved: with their version. */
function saved() {
  return { ...groundStore.getState().settings, v: GROUND_VERSION };
}

async function save() {
  mirror();
  await setSetting(GROUND_KEY, saved()).catch((error: unknown) => {
    toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow });
  });
}

function update(patch: Partial<GroundSettings>) {
  groundStore.setState((state) => ({ settings: { ...state.settings, ...patch } }));
}

/** Plain or a built-in picture, at once; the user's image stays kept, to be chosen again. */
export async function chooseBuiltInGround(id: BuiltInGround | typeof PLAIN_GROUND) {
  update({ id });
  await save();
}

/** The user's image kept from before, shown again. */
export async function chooseSavedImage() {
  const { file } = groundStore.getState().settings;
  if (!file) return;
  update({ id: "image" });
  showImageIfDrawn();
  await save();
}

/**
 * A picture the user picked: copied into the app's folder (the one kept before goes), then shown. Refused (not an
 * image, too large, unreadable), it says so and leaves the ground as it was.
 */
export async function importGroundImage(path: string) {
  let file: string;
  try {
    file = await importBackground(path);
  } catch (error) {
    toastError(messages(appMessages).groundImportFailed, { error });
    return;
  }
  shown = null;
  update({ id: "image", file });
  showImageIfDrawn();
  await save();
}

/** Forgets the user's image and deletes its copy: the ground goes back to the default when it showed the image. */
export async function removeGroundImage() {
  const { settings } = groundStore.getState();
  const file = settings.file;
  if (!file) return;
  reading++;
  shown = null;
  setImageUrl(null);
  groundStore.setState({ failed: null });
  update({ id: settings.id === "image" ? DEFAULT_GROUND : settings.id, file: null });
  await save();
  await removeBackground(file).catch((error: unknown) => console.warn(`ground: the background image ${file} could not be deleted: ${String(error)}`));
}

/**
 * Dim, Blur, Frost, Opacity or Terminal opacity, while a slider moves: on screen at once, saved only when `commit` says the move is over
 * (the slider's release, a key), so a drag writes the settings once.
 */
export async function setGroundLevel(patch: Partial<Pick<GroundSettings, "dim" | "blur" | "frost" | "opacity" | "terminalOpacity">>, commit: boolean) {
  const { settings } = groundStore.getState();
  update({
    dim: clamp(patch.dim ?? settings.dim, GROUND_DIM_MIN, GROUND_DIM_MAX, settings.dim),
    blur: clamp(patch.blur ?? settings.blur, 0, GROUND_BLUR_MAX, settings.blur),
    frost: clampFrost(patch.frost ?? settings.frost),
    opacity: clampOpacity(patch.opacity ?? settings.opacity),
    terminalOpacity: clampTerminalOpacity(patch.terminalOpacity ?? settings.terminalOpacity),
  });
  if (commit) await save();
}
