import { call } from "./invoke";
import { decodeOutputImage, type OutputImage } from "./outputImage";

/**
 * The picture behind the Glass theme. The page cannot read a file the user picks (no file-system plugin, no asset
 * protocol), so the commands of `src-tauri/src/commands/background.rs` copy it into the app's data folder and read
 * it back as bytes, which the page draws from a `blob:` URL. Only one picture is kept, and it is named by the bare
 * file name `importBackground` answers, never by a path.
 */

/** The extensions the open dialog offers: the command takes PNG, JPEG and WebP, 25 MB at most, and refuses a GIF. */
export const BACKGROUND_EXTENSIONS = ["png", "jpg", "jpeg", "webp"] as const;

/**
 * Copies the picture at `path` (an absolute local path the dialog gave) into the app's data folder, deletes the
 * picture kept before, and answers the new file's bare name, which `readBackground` and `removeBackground` take.
 */
export const importBackground = (path: string) => call<string>("import_background", { path });

/** Reads a kept picture back: the same frame as an output's image, so the page decodes it the same way. */
export async function readBackground(name: string): Promise<OutputImage> {
  return decodeOutputImage(await call<ArrayBuffer | number[]>("read_background", { name }));
}

/** Deletes a kept picture; one that is already gone is not an error. */
export const removeBackground = (name: string) => call<void>("remove_background", { name });
