/** The sizes of the picture: how large it is drawn in its place, and how large a frame is asked for. */
import { frameCap, type Size } from "@/engine/browser/devices";

/** The page whole in its place, never drawn larger than it is. */
export function fitPage(area: Size, page: Size): Size {
  if (area.width <= 0 || area.height <= 0 || page.width <= 0 || page.height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, area.width / page.width, area.height / page.height);
  return { width: Math.round(page.width * scale), height: Math.round(page.height * scale) };
}

/** What a picture is asked at before the page said its size, and where a place has none yet. */
export const FIRST_AREA: Size = { width: 1280, height: 800 };

/** The frame to ask for: the pixels the picture takes on the screen, at the canvas's zoom. */
export function capFor(area: Size, page: Size | null, zoom: number, pixelRatio: number): Size {
  const place = area.width > 0 && area.height > 0 ? area : FIRST_AREA;
  return frameCap(page ? fitPage(place, page) : place, zoom, pixelRatio, page ?? place);
}

export const bytes = (size: number): string =>
  size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${Math.round(size / 1024)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`;

/** The website an address is on, as a page's box is signed with: never the page's own words. */
export function siteOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}
