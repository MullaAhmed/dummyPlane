import { messages } from "@/i18n";
import { engineCopyMissed, engineStart } from "@/ipc/engine";
import { toastError } from "@/lib/errorToast";
import { messageOf } from "./connection";
import { ensureEngine } from "./engine";
import { engineMessages } from "./messages";
import { superviseEngine } from "./supervisor";

/** How long a live engine has to answer whether it is there. Past it, its connection is replaced: no harm if it was. */
const PROBE_LIMIT = 10_000;
/** How often a held connection is asked. One that died in silence (the engine froze, the PC slept with the window left
 * as it was) looks open, and nothing else would notice until the person came back to the window. */
const BEAT = 30_000;

/** The app's one link to the engine: every chat goes through it, and it comes back by itself when it is lost. */
export const engineLink = superviseEngine({
  connect: ensureEngine,
  probe: async (connection) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("The engine does not answer")), PROBE_LIMIT);
    });
    try {
      await Promise.race([connection.call("server.probe", {}), late]);
    } finally {
      clearTimeout(timer);
    }
  },
  // No engine where dummyPlane looks, its home held by another dummyPlane, one of another version, or a database that
  // stops it (which the person answers): trying again by itself would find the same. One that could not be got is a large download: it starts again when the person asks.
  isBlocked: (error) => /^engine-(missing|owned|version|fetch|damaged):/.test(messageOf(error)),
});

/**
 * A chat is about to be placed: the engine is started now, beside the question asked before it, if this PC has it. Its
 * start takes seconds (measured 2.5 to 36 s on a loaded PC), the question one to eight: the card's own start then finds it
 * running. Nothing is downloaded here, for a start the person may still give up at the question, and nothing connects:
 * the card does both once it is placed.
 */
export function warmEngine(): void {
  if (engineLink.link.phase !== "off") return;
  void engineStart().catch(() => undefined);
}

let beat: ReturnType<typeof setInterval> | undefined;
engineLink.onChange((link) => {
  clearInterval(beat);
  if (link.phase === "connected") beat = setInterval(() => engineLink.wake(), BEAT);
});

// A start that could not copy the chats' database says so here, once.
engineLink.onChange((link) => {
  if (link.phase !== "connected") return;
  void Promise.resolve()
    .then(() => engineCopyMissed())
    .then((missed) => {
      if (!missed) return;
      const t = messages(engineMessages).noCopy;
      toastError(t.title, { next: t[missed.why], error: missed.detail });
    })
    // Nothing to ask where there is no app around the page.
    .catch(() => {});
});

// A PC that slept, or a window out of sight, may hold a connection that died in silence.
if (typeof window !== "undefined") {
  window.addEventListener("focus", () => engineLink.wake());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") engineLink.wake();
  });
}
