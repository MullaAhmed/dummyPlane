import { AppError, call } from "./invoke";

/**
 * An image file an output shows (`Image` in `src/openui`), read by the one command that answers for image files only
 * (`src-tauri/src/commands/output_image.rs`: an absolute local path, png, jpg, jpeg, webp or gif, its first bytes an
 * image's, 20 MB at most). It answers raw bytes: one byte for the image's type, the file's modification time in
 * milliseconds (eight bytes, big-endian), then the image itself.
 */

/** What the command shows (`src-tauri/src/commands/output_image.rs` is the judge; the page uses these to say why, and to warn an agent). */
export const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;
/** An absolute path on a local drive, with forward slashes: `D:/shots/a.png`, `/home/me/a.png` (not `//server/share`). */
export const LOCAL_PATH = /^(?:[A-Za-z]:\/|\/(?!\/))/;

/** The type byte of the frame, as Rust's `Kind` numbers it. */
const MIME = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
const HEADER = 1 + 8;

export interface OutputImage {
  mime: (typeof MIME)[number];
  /** The file's modification time, in milliseconds since 1970: what tells an image that changed from the same one. */
  modified: number;
  bytes: Uint8Array;
}

/** Reads the command's answer; throws on one that is not an image's frame. */
export function decodeOutputImage(frame: ArrayBuffer | ArrayBufferView | number[]): OutputImage {
  const all = Array.isArray(frame) ? Uint8Array.from(frame) : ArrayBuffer.isView(frame) ? new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength) : new Uint8Array(frame);
  const mime = MIME[all[0]];
  if (all.length <= HEADER || !mime) throw new AppError("io", "The image's frame is not one");
  const time = new DataView(all.buffer, all.byteOffset + 1, 8);
  return { mime, modified: Number(time.getBigUint64(0)), bytes: all.subarray(HEADER) };
}

export async function readOutputImage(path: string): Promise<OutputImage> {
  return decodeOutputImage(await call<ArrayBuffer | number[]>("read_output_image", { path }));
}

/** Why an image is not shown, in the words of the placeholder (`src/openui/image.tsx`). */
export type ImageRefusal = "notFound" | "refused" | "tooLarge" | "unreadable" | "elsewhere";

/**
 * A refusal of the command by its kind: not found, too large, refused (not an image, not a regular file, a path that
 * is not absolute and local), or anything else the file system said (a right refused, a file in use).
 */
export function refusalOf(error: unknown): ImageRefusal {
  if (!(error instanceof AppError)) return "unreadable";
  switch (error.kind) {
    case "notFound":
      return "notFound";
    case "invalidInput":
      return "refused";
    case "tooLarge":
      return "tooLarge";
    // A browser of web access: this PC's files are not read there (`@/outputPage/doors`).
    case "elsewhere":
      return "elsewhere";
    default:
      return "unreadable";
  }
}
