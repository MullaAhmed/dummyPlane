import { engineStart } from "@/ipc/engine";

/*
 * The engine takes seconds to start, and the window asked for it only once its canvas was read. Where the app was last
 * left with chats on it, the engine starts with the window: the chats' own request then finds it under way.
 */

const KEY = "engine.early";

/** Whether the canvases now open hold chats: what the next start goes by. */
export function noteChats(any: boolean): void {
  if (typeof localStorage === "undefined" || (localStorage.getItem(KEY) === "1") === any) return;
  if (any) localStorage.setItem(KEY, "1");
  else localStorage.removeItem(KEY);
}

/** At the window's start. What it cannot do (no engine yet, a damaged database) the first chat asks again, and says. */
export function startEngineEarly(): void {
  if (typeof localStorage === "undefined" || localStorage.getItem(KEY) !== "1") return;
  void Promise.resolve()
    .then(engineStart)
    .catch((error: unknown) => console.warn("the engine did not start with the window", error));
}
