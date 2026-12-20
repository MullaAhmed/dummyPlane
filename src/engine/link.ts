import { messageOf } from "./connection";
import { ensureEngine } from "./engine";
import { superviseEngine } from "./supervisor";

/** How long a live engine has to answer whether it is there. Past it, its connection is replaced: no harm if it was. */
const PROBE_LIMIT = 10_000;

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
  // No engine where dummyPlane looks, its home held by another dummyPlane, or one of another version: trying again
  // by itself would find the same. One that could not be got is a large download: it starts again when the person asks.
  isBlocked: (error) => /^engine-(missing|owned|version|fetch):/.test(messageOf(error)),
});

// A PC that slept, or a window out of sight, may hold a connection that died in silence.
if (typeof window !== "undefined") {
  window.addEventListener("focus", () => engineLink.wake());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") engineLink.wake();
  });
}
