import { GLOBALS_UPDATED, UPDATE_GLOBALS } from "storybook/internal/core-events";
import { addons } from "storybook/preview-api";

type Globals = Record<string, unknown>;

interface PreviewWindow {
  __STORYBOOK_PREVIEW__?: { storyStoreValue?: { userGlobals: { get(): Globals } } };
  __STORYBOOK_ADDONS_CHANNEL__?: { on(event: string, listener: () => void): void; off(event: string, listener: () => void): void };
}

/** The toolbar's choices as a page of the preview holds them; undefined where there is none (the manager, another site). */
function globalsOf(page: Window): Globals | undefined {
  try {
    return (page as unknown as PreviewWindow).__STORYBOOK_PREVIEW__?.storyStoreValue?.userGlobals.get();
  } catch {
    return undefined;
  }
}

/** This page's own choices: an event alone does not say whose they are, as the frames of a Docs page send theirs too. */
export const ownGlobals = () => globalsOf(window);

/** Those of the Docs page this story is framed in: Storybook opens its frames without them. */
export const framingGlobals = () => (window.parent === window ? undefined : globalsOf(window.parent));

/** A story framed in a Docs page changes with the toolbar, which Storybook tells the page only. */
export function followPage() {
  const channel = framingGlobals() && (window.parent as unknown as PreviewWindow).__STORYBOOK_ADDONS_CHANNEL__;
  if (!channel) return;
  const changed = () => {
    const page = framingGlobals();
    const own = ownGlobals();
    if (!page || !own || (page.palette === own.palette && page.ground === own.ground)) return;
    addons.getChannel().emit(UPDATE_GLOBALS, { globals: { palette: page.palette, ground: page.ground } });
  };
  channel.on(GLOBALS_UPDATED, changed);
  window.addEventListener("pagehide", () => channel.off(GLOBALS_UPDATED, changed));
}
