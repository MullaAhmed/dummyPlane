import { listen } from "@tauri-apps/api/event";
import { messages } from "@/i18n";
import { LINKS_EVENT, linksTake } from "@/ipc/links";
import { toastError } from "@/lib/errorToast";
import { linkMessages } from "./messages";
import { openThreadLink } from "./openLink";
import { parseOpenLink } from "./t3Link";

/**
 * Links from outside dummyPlane (`dummyplane://open?url=<T3 thread link>`, from Windows or the browser extension): taken
 * from Rust at the start and whenever it says one waits. Untrusted: only `open` with one T3 thread link is read
 * (`parseOpenLink`), every other parameter ignored, and it only opens or shows a thread (`openThreadLink`, "outside").
 */
async function takeLinks(): Promise<void> {
  const links = await linksTake().catch(() => [] as string[]);
  for (const link of links) {
    const ref = parseOpenLink(link);
    if (ref) await openThreadLink(ref, "outside");
    else toastError(messages(linkMessages).openFailed, { next: messages(linkMessages).notALinkNext });
  }
}

/** Opens the links handed over from now on, and those that waited for the page. */
export async function installOutsideLinks(): Promise<() => void> {
  const stop = await listen(LINKS_EVENT, () => void takeLinks());
  void takeLinks();
  return stop;
}
