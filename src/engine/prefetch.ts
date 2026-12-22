import { logInfo } from "@/app/log";
import { enginePrefetch } from "@/ipc/engine";
import { messageOf } from "./connection";

/** How long the app is up before the engine is fetched ahead: past its start, whose reads and launches come first. */
export const SETTLE = 45_000;
/** The longest the page waits for an idle moment past that. */
const IDLE_LIMIT = 30_000;
/** How long after a try that came to nothing the next one is made: the line may be back, the connection no longer metered. */
export const RETRY = [10, 30, 120, 360].map((minutes) => minutes * 60_000);

/** What a try ends in that is not tried again: it is here, or it is not wanted. */
const SETTLED = new Set(["got", "here", "busy", "removed", "pointed"]);

let installed = false;

function whenAtRest(run: () => void) {
  const page = globalThis as { requestIdleCallback?: (run: () => void, options: { timeout: number }) => number };
  if (typeof page.requestIdleCallback === "function") page.requestIdleCallback(run, { timeout: IDLE_LIMIT });
  else run();
}

/**
 * Has this PC get the engine once the app is up and at rest, so that the first chat finds it there (it waited 38 s for a
 * download of 198 MB). The work is Rust's (`engine_prefetch`): at the lowest priority, checked, never twice at once, nothing
 * where the person removed the engine in Settings or the connection is metered, and the engine is not started. Quiet
 * whatever happens: a try that fails (no line, a refused address, a full disk) is tried again later, never shown. A chat
 * that asks for the engine meanwhile joins the download and shows how far it is.
 */
export function installEnginePrefetch(): void {
  if (installed) return;
  installed = true;
  let tried = 0;
  const attempt = async () => {
    let outcome: string;
    try {
      outcome = await enginePrefetch();
    } catch (error) {
      outcome = `failed: ${messageOf(error)}`;
    }
    logInfo(`engine: fetched ahead: ${outcome}`);
    if (SETTLED.has(outcome) || tried >= RETRY.length) return;
    setTimeout(() => whenAtRest(() => void attempt()), RETRY[tried++]);
  };
  setTimeout(() => whenAtRest(() => void attempt()), SETTLE);
}

/** For the tests: the next call installs again. */
export function forgetEnginePrefetch(): void {
  installed = false;
}
