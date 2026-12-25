import { luminance } from "@/theme/colorMath";
import { hex, type PictureEnds } from "@/theme/glass";

/**
 * How wide a picture is read, in pixels. Stretched over the window, each stands for about 70 px of it, what the panes' blur
 * at its default (20 px) mixes: read finer, a spot no pane ever shows would make the edge stronger everywhere. Under
 * READ_BLUR of blur in all, such a spot does show, and what is read here says too little.
 */
const READ_WIDTH = 24;
export const READ_BLUR = 18;

/** The lightest and the darkest colour among RGBA pixels; null for none. */
export function endsOf(pixels: ArrayLike<number>): PictureEnds | null {
  let [light, dark] = ["", ""];
  let [most, least] = [-1, 2];
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const color = hex([pixels[i], pixels[i + 1], pixels[i + 2]]);
    const lum = luminance(color);
    if (lum > most) [most, light] = [lum, color];
    if (lum < least) [least, dark] = [lum, color];
  }
  return light && dark ? { light, dark } : null;
}

/**
 * The lightest and the darkest place of the user's picture, read small: what the edge of a field is worked out for
 * (src/theme/glass.ts), rather than for a white picture, over which it would have to be far stronger than it need be on
 * this one. Null when it cannot be read: the edge is then held over the worst picture there is, as the text always is.
 */
export async function pictureEnds(image: Blob): Promise<PictureEnds | null> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return null;
  try {
    const bitmap = await createImageBitmap(image, { resizeWidth: READ_WIDTH, resizeQuality: "medium" });
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return endsOf(data);
  } catch (error) {
    console.warn(`ground: the picture's light could not be read: ${String(error)}`);
    return null;
  }
}
