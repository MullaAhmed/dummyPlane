import type { OutputDoors, OutputLook } from "./shown";

/**
 * The ways out of the outputs drawn in the Chat view's page, for the modules that stand there for the app's own
 * (`./stubs`): an image is asked with the output that shows it, a link is opened by the app.
 */
const drawn = new Map<string, OutputDoors>();
export const setDoors = (id: string, doors: OutputDoors) => void drawn.set(id, doors);
export const dropDoors = (id: string) => void drawn.delete(id);

/** An image, by the first output drawn that may show it: the app reads only a path that stands in that output's program. */
export async function readImage(path: string): Promise<ArrayBuffer | number[]> {
  let refused: unknown = null;
  for (const { image } of drawn.values()) {
    if (!image) continue;
    try {
      return await image(path);
    } catch (error) {
      // Another output may be the one that names it.
      if (refused === null || (error as { kind?: unknown }).kind !== "invalidInput") refused = error;
    }
  }
  throw refused ?? { kind: "elsewhere", message: "" };
}

export const openIn = (url: string) => [...drawn.values()][0]?.link(url);

export type { OutputLook };
