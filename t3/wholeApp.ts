// The way from the chats' page to the whole app, in a browser that may use it and on a screen large enough for a canvas
// (src/follower/size.ts has the same numbers): a button, never a jump, which would reload under someone who is writing.

const LEAST = "(min-width: 960px) and (min-height: 500px)";
const LOOK =
  "position:fixed;right:16px;bottom:16px;z-index:30;padding:7px 14px;border-radius:999px;font:500 13px/18px inherit;cursor:pointer;" +
  "border:1px solid var(--border);background:var(--popover, var(--background));color:var(--foreground);box-shadow:0 4px 16px rgb(0 0 0 / .18)";

/** Draws it once the PC says that this browser may, and only while the screen is large enough. Not in the whole app's own frame. */
export async function offerWholeApp(win: Window & typeof globalThis): Promise<void> {
  if (win.parent !== win) return;
  const answer = await win.fetch("/dp/me").catch(() => null);
  // An older dummyPlane says nothing of rights: it has no whole app to open.
  const { rights } = ((await answer?.json().catch(() => null)) ?? {}) as { rights?: unknown };
  if (!Array.isArray(rights) || !rights.includes("app")) return;
  const button = win.document.createElement("button");
  button.type = "button";
  button.textContent = "Open the whole app";
  button.style.cssText = LOOK;
  button.addEventListener("click", () => win.location.assign("/app/"));
  const large = win.matchMedia(LEAST);
  const show = () => (large.matches ? win.document.body.append(button) : button.remove());
  large.addEventListener("change", show);
  show();
}
