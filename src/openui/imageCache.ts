import { createContext, useEffect, useRef, useState } from "react";
import { readOutputImage, refusalOf, type ImageRefusal } from "@/ipc/outputImage";

/**
 * The images an output shows, as `blob:` URLs. The page reads a file once
 * (`read_output_image`, the one command that answers for image files) and turns
 * its bytes into a URL the `<img>` can use under the CSP (`img-src blob:`). An
 * image lives as long as something shows it: two parts showing one path (a
 * thumbnail and its enlarged view, the same screenshot twice in one output)
 * share one read and one URL, and the last to let go revokes it.
 */

export interface Held {
  path: string;
  url: string;
  /** The file's modification time: a read that finds the same keeps this URL, one that finds another makes a new one. */
  modified: number;
  holders: number;
}

/** The newest image of each path that something holds. */
const held = new Map<string, Held>();
/** The reads under way: a second part asking for the same path waits for the first. */
const reading = new Map<string, Promise<Held>>();

function start(path: string): Promise<Held> {
  const read = readOutputImage(path)
    .then((image) => {
      const now = held.get(path);
      if (now && now.modified === image.modified) return now;
      const entry: Held = { path, modified: image.modified, url: URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mime })), holders: 0 };
      // Whoever holds the older one keeps it until they let go.
      held.set(path, entry);
      return entry;
    })
    .finally(() => reading.delete(path));
  reading.set(path, read);
  return read;
}

/** The image of `path`, read from disk now (once for everyone asking at the same time); hold it, and `release` it. */
export function acquire(path: string): Promise<Held> {
  return (reading.get(path) ?? start(path)).then((entry) => {
    entry.holders++;
    return entry;
  });
}

export function release(entry: Held): void {
  if (--entry.holders > 0) return;
  if (held.get(entry.path) === entry) held.delete(entry.path);
  URL.revokeObjectURL(entry.url);
}

export type ImageState = { status: "loading" } | { status: "ready"; url: string } | { status: "refused"; reason: ImageRefusal };

/**
 * What an output changes by: its program's text, empty while it streams (no file
 * is read again for each chunk). The image of a path is read again when it
 * changes, since the file may have been written again; the same modification
 * time keeps the URL it has.
 */
export const ImageRevision = createContext("");

/** The state of the image at `path`: reading, a URL to draw, or why it is refused. A URL is revoked when its last user goes. */
export function useOutputImage(path: string, revision: string): ImageState {
  const [state, setState] = useState<ImageState>({ status: "loading" });
  const current = useRef<Held | null>(null);
  const drop = () => {
    if (current.current) release(current.current);
    current.current = null;
  };
  useEffect(() => {
    let live = true;
    if (current.current && current.current.path !== path) {
      drop();
      setState({ status: "loading" });
    }
    acquire(path).then(
      (entry) => {
        if (!live) return release(entry);
        const before = current.current;
        current.current = entry;
        // After the new one is held: an unchanged image is the same entry, and stays held throughout.
        if (before) release(before);
        setState((now) => (now.status === "ready" && now.url === entry.url ? now : { status: "ready", url: entry.url }));
      },
      (error: unknown) => {
        if (!live) return;
        drop();
        setState({ status: "refused", reason: refusalOf(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [path, revision]);
  useEffect(() => drop, []);
  return state;
}
