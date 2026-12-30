// The Chat view's client in a browser of the person's (web access): no app frames it, so what the app says comes from the
// page's own server as events, and what the page asks goes back to it (src-tauri/src/chat_client/remote.rs).

/** What the app can answer a page it has no window beside: the thread on screen, who sent a message, back to chat view, a question's answer, a stricter mode, a model or a level, whether a message may go. */
const ASKED = ["route", "who", "back", "asked", "mode", "model", "maySend"];
const AGAIN_MS = 3000;

/** Whether the whole app in a browser frames this page (src/follower/Chats.tsx): a page of this same address, under /app/. */
function framedHere(win: Window): boolean {
  try {
    return win.parent.location.origin === win.location.origin && /^\/app(\/|$)/.test(win.parent.location.pathname);
  } catch {
    // Another site's page: its address is not for this one to read.
    return false;
  }
}

/** The server wrote that this page is a browser's, not the app's frame: on its own there, or in the whole app's page. */
export const isRemote = (win: Window): boolean => (win.parent === win || framedHere(win)) && win.document.querySelector('meta[name="dp-remote"]') !== null;

/** Whether the app's own window frames this page. The whole app in a browser does too, with nothing of the window beside it. */
export const inAppWindow = (win: Window): boolean => win.parent !== win && !isRemote(win);

/** `take` gets each message of the app's; `arrived`, each time the server knows the page (anew after a cut). */
export function connectRemote(win: Window & typeof globalThis, take: (message: unknown) => void, arrived: () => void) {
  let page: number | null = null;
  const again = () => win.setTimeout(() => void check(), AGAIN_MS);
  /** The events ended for good: this browser was taken off the list (pair again), or the app is closed (wait for it). */
  async function check() {
    const answer = await win.fetch("/dp/me").catch(() => null);
    if (answer?.status === 401) win.location.replace("/pair");
    else if (answer?.ok) listen();
    else again();
  }
  function listen() {
    const events = new win.EventSource("/dp/events");
    events.onmessage = ({ data }: MessageEvent<string>) => {
      const message = JSON.parse(data) as { dp?: unknown; page?: unknown };
      if (message.dp === "hello" && typeof message.page === "number") {
        page = message.page;
        arrived();
      } else take(message);
    };
    events.onerror = () => {
      page = null;
      // Else the browser connects again by itself.
      if (events.readyState === win.EventSource.CLOSED) again();
    };
  }
  listen();
  return {
    connected: () => page !== null,
    tell(message: Record<string, unknown>) {
      if (page === null || !ASKED.some((key) => key in message)) return;
      win.fetch(`/dp/tell?page=${page}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message) }).catch(() => {});
    },
  };
}
