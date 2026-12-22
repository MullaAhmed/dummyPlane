// The one kind of link this extension hands over: a T3 Code thread on its hosted page, read strictly. The same rules as
// dummyPlane's own reader (src/links/t3Link.ts), which reads it again on arrival: the extension trusts nothing either.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const THREAD = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/;
const MAX_LINK = 2048;

/** The canonical link of the thread `url` names (https://app.t3.codes/threads/<environment>/<thread>), or null. */
export function threadLinkOf(url) {
  if (typeof url !== "string" || url.length > MAX_LINK || /[\s\u0000-\u001f\u007f]/.test(url)) return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "app.t3.codes" || parsed.port || parsed.username || parsed.password) return null;
  const parts = parsed.pathname.split("/").slice(1);
  if (parts.at(-1) === "") parts.pop();
  if (parts.length !== 3 || parts[0] !== "threads") return null;
  const environment = parts[1];
  const thread = parts[2].replace(/%3a/gi, ":");
  if (!UUID.test(environment) || !THREAD.test(thread)) return null;
  return `https://app.t3.codes/threads/${environment.toLowerCase()}/${thread}`;
}

/** The hand-off to dummyPlane: Windows opens it with the app registered for dummyplane://. */
export const handoffOf = (link) => `dummyplane://open?url=${encodeURIComponent(link)}`;
