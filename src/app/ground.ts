import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { importBackground, readBackground, removeBackground } from "@/ipc/background";
import { toastError } from "@/lib/errorToast";
import { appMessages } from "./messages";

/*
 * The Glass palette's ground (tokens.css, index.css): what shows behind the canvas and under the frosted panes. One of
 * the built-in grounds (CSS gradients, `--dp-ground-<id>` in tokens.css, chosen by `data-ground` on <html>) or the
 * user's own image, under a scrim of the canvas color (Dim) and a blur (Blur).
 *
 * The image never travels as a path or a data URL: Rust copies the chosen file into the app's data folder
 * (src-tauri/src/commands/background.rs) and names it; the settings keep that bare name, and the page reads the bytes
 * back and shows them from a `blob:` URL (the CSP allows no other way). An image that cannot be read gives way to
 * the default ground, with a warning in the console only.
 */

/** The built-in grounds, in the order the Themes section shows them; the first is the default. */
export const BUILT_IN_GROUNDS = ["aurora", "dusk", "tide", "graphite"] as const;
export type BuiltInGround = (typeof BUILT_IN_GROUNDS)[number];
export type GroundId = BuiltInGround | "image";

export const GROUND_KEY = "ui.ground";
export const DEFAULT_GROUND: BuiltInGround = "aurora";

/**
 * Dim: how much of the canvas color covers the picture, from 0 to 1. Its floor keeps every text role at 4.5:1 on a
 * pane over the brightest picture (legibility.test.ts composes it): the slider never goes under it.
 */
export const GROUND_DIM_MIN = 0.35;
export const GROUND_DIM_MAX = 0.85;
export const DEFAULT_DIM = 0.4;
/** Blur: how much the picture itself is softened, in CSS pixels. */
export const GROUND_BLUR_MAX = 40;
export const DEFAULT_BLUR = 0;

export interface GroundSettings {
  /** What the ground shows: a built-in, or the user's image. */
  id: GroundId;
  /** The user's image, by the bare name Rust gave it; kept while a built-in shows, so the image can be chosen again. */
  file: string | null;
  dim: number;
  blur: number;
}

export const DEFAULT_GROUND_SETTINGS: GroundSettings = { id: DEFAULT_GROUND, file: null, dim: DEFAULT_DIM, blur: DEFAULT_BLUR };

function isBuiltIn(value: unknown): value is BuiltInGround {
  return (BUILT_IN_GROUNDS as readonly unknown[]).includes(value);
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Anything unreadable (missing, corrupted, out of range) reads as the default, field by field. */
export function readGround(raw: unknown): GroundSettings {
  if (typeof raw !== "object" || raw === null) return DEFAULT_GROUND_SETTINGS;
  const value = raw as Record<string, unknown>;
  const file = typeof value.file === "string" && value.file.length > 0 ? value.file : null;
  const id: GroundId = isBuiltIn(value.id) ? value.id : value.id === "image" && file ? "image" : DEFAULT_GROUND;
  return {
    id,
    file,
    dim: clamp(value.dim, GROUND_DIM_MIN, GROUND_DIM_MAX, DEFAULT_DIM),
    blur: clamp(value.blur, 0, GROUND_BLUR_MAX, DEFAULT_BLUR),
  };
}

interface GroundState {
  settings: GroundSettings;
  /** The user's image as a `blob:` URL, once read; null before, and when it could not be. */
  imageUrl: string | null;
  /**
   * The image that could not be read this session: the default ground shows in its place, and the settings keep its
   * name, so the next start tries it again and a save meanwhile never forgets the copy (which Remove still deletes).
   */
  failed: string | null;
}

export const groundStore = createStore<GroundState>()(() => ({ settings: DEFAULT_GROUND_SETTINGS, imageUrl: null, failed: null }));

export function useGround(): GroundState {
  return useStore(groundStore);
}

/** What public/first-paint.js reads before the first paint: the ground's id and its scrim and blur, never the image. */
function mirror() {
  const { id, dim, blur } = groundStore.getState().settings;
  try {
    localStorage.setItem("dp.ground", JSON.stringify({ id, dim, blur }));
  } catch {
    // No storage: the next start paints the default ground until the settings are read.
  }
}

/** The ground on the root element: its id (`data-ground`), its scrim and blur, and the user's image once read. */
export function applyGround(root: HTMLElement = document.documentElement) {
  const { settings, imageUrl, failed } = groundStore.getState();
  root.dataset.ground = settings.id === "image" && failed !== null && failed === settings.file ? DEFAULT_GROUND : settings.id;
  root.style.setProperty("--dp-ground-dim", String(settings.dim));
  root.style.setProperty("--dp-ground-blur", `${settings.blur}px`);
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
    setImageUrl(URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mime })));
  } catch (error) {
    if (mine !== reading) return;
    console.warn(`ground: the background image ${file} could not be read, the default ground shows instead: ${String(error)}`);
    shown = null;
    setImageUrl(null);
    groundStore.setState({ failed: file });
  }
}

/** Reads the image only while Glass shows it: another palette never pays for a picture it does not draw. */
function showImageIfDrawn(palette: string | undefined = document.documentElement.dataset.palette) {
  const { settings } = groundStore.getState();
  if (palette === "glass" && settings.id === "image" && settings.file) void showImage(settings.file);
}

/** At startup, before the first render: keeps the root in step with the store, and reads the image when Glass is chosen. */
export function startGround(watchPalette: (listener: () => void) => () => void) {
  groundStore.subscribe(() => applyGround());
  watchPalette(() => showImageIfDrawn());
  applyGround();
}

/** At boot. Unreadable or unreachable settings keep the defaults, silently. */
export async function loadGroundSettings() {
  try {
    groundStore.setState({ settings: readGround(await getSetting<unknown>(GROUND_KEY)) });
    mirror();
    showImageIfDrawn();
  } catch (error) {
    console.warn(`ground settings: ${String(error)}`);
  }
}

async function save() {
  mirror();
  await setSetting(GROUND_KEY, groundStore.getState().settings).catch((error: unknown) => {
    toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow });
  });
}

function update(patch: Partial<GroundSettings>) {
  groundStore.setState((state) => ({ settings: { ...state.settings, ...patch } }));
}

/** A built-in ground, at once; the user's image stays kept, to be chosen again. */
export async function chooseBuiltInGround(id: BuiltInGround) {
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
 * Dim or Blur, while a slider moves: on screen at once, saved only when `commit` says the move is over (the slider's
 * release, a key), so a drag writes the settings once.
 */
export async function setGroundLevel(patch: Partial<Pick<GroundSettings, "dim" | "blur">>, commit: boolean) {
  const { settings } = groundStore.getState();
  update({
    dim: clamp(patch.dim ?? settings.dim, GROUND_DIM_MIN, GROUND_DIM_MAX, settings.dim),
    blur: clamp(patch.blur ?? settings.blur, 0, GROUND_BLUR_MAX, settings.blur),
  });
  if (commit) await save();
}
