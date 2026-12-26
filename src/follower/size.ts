import { useSyncExternalStore } from "react";

/**
 * The least screen the whole app is for: dummyPlane's own smallest width, and a height that keeps out a phone on its side
 * and lets in a laptop at 150 %. `app.html` says it a first time, before anything of the canvas is asked for.
 */
export const LEAST_WIDTH = 960;
export const LEAST_HEIGHT = 500;

const isField = (element: Element | null) => element !== null && (element.matches("input, textarea, select") || (element as HTMLElement).isContentEditable);

/** Whether a field has the keyboard, in this page or in the chats' own inside it. */
function writes(): boolean {
  const at = document.activeElement;
  if (at instanceof HTMLIFrameElement) {
    try {
      return isField(at.contentDocument?.activeElement ?? null);
    } catch {
      return false;
    }
  }
  return isField(at);
}

let fits = true;
const read = () => {
  const wide = window.innerWidth >= LEAST_WIDTH;
  const high = window.innerHeight >= LEAST_HEIGHT;
  // The height lost while someone writes is their screen's keyboard, not a smaller screen.
  if (wide && !high && fits && writes()) return;
  fits = wide && high;
};
const watch = (heard: () => void) => {
  const listener = () => {
    const was = fits;
    read();
    if (fits !== was) heard();
  };
  listener();
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
};

export const useFits = () => useSyncExternalStore(watch, () => fits);
