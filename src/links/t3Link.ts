/**
 * Upstream's thread links (the user, 2026-12-22), read strictly: a link may come from anywhere (a paste, a page, a
 * terminal, another program through `dummyplane://open?url=…`), so only its two ids are taken from it, each checked
 * against a narrow pattern, and everything else in it (its host, its query, its hash) is dropped. A link only says which
 * thread: what it opens, and how, is dummyPlane's (`./openLink.ts`).
 *
 * The forms, as upstream 0.1.16 writes them (apps/web/src/routes):
 * - `https://app.t3.codes/threads/<environmentId>/<threadId>`: the link upstream's "Copy link" gives;
 * - `http(s)://<host>:<port>/<environmentId>/<threadId>`: a page an upstream server serves itself;
 * - `…/linked/<viaEnvironmentId>/<environmentId>/<threadId>`: a thread of a linked environment, reached through another;
 * - `dummyplane://open/threads/<environmentId>/<threadId>`: dummyPlane's own, the one every "Copy link" gives;
 * - `dummyplane://open?url=<one of upstream's>`: the same, handed over from outside (the browser extension, Windows).
 */

/** A thread named by a link: the upstream environment (one per engine home) and the thread in it. */
export interface T3ThreadRef {
  environmentId: string;
  threadId: string;
}

/** The host of upstream's hosted page. */
export const T3_APP_HOST = "app.t3.codes";

/** Longer than any link of ours, short enough that nothing can be smuggled in a giant one. */
const MAX_LINK = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A thread id: an engine's own (a UUID) or an import (`import:<instance>:<session>`). Never a slash, a dot or a space. */
const THREAD = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,199}$/;

/** `segment` as an environment id, lowercased; null when it is not one. */
export function environmentIdOf(segment: string): string | null {
  return UUID.test(segment) ? segment.toLowerCase() : null;
}

/** `segment` as a thread id; only `%3A` (a `:` some copies encode) is decoded, anything else encoded is refused. */
export function threadIdOf(segment: string): string | null {
  const id = segment.replace(/%3a/gi, ":");
  return THREAD.test(id) ? id : null;
}

const refOf = (environment: string | undefined, thread: string | undefined): T3ThreadRef | null => {
  const environmentId = environmentIdOf(environment ?? "");
  const threadId = threadIdOf(thread ?? "");
  return environmentId && threadId ? { environmentId, threadId } : null;
};

/** A URL that parses, with no user name or password in it (`https://app.t3.codes@evil/…` reads as another host). */
function urlOf(text: string, protocols: readonly string[]): URL | null {
  if (text.length > MAX_LINK || /[\s\u0000-\u001f\u007f]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!protocols.includes(url.protocol) || url.username || url.password) return null;
  return url;
}

/** The path's segments; null for an empty one in the middle (`//`), which no upstream link has. */
function segmentsOf(url: URL): string[] | null {
  const parts = url.pathname.split("/").slice(1);
  if (parts.at(-1) === "") parts.pop();
  return parts.every(Boolean) ? parts : null;
}

/** The thread an upstream link names; null for anything that is not exactly one. A `dummyplane://open` link is not (see `parseLink`). */
export function parseT3Link(text: string): T3ThreadRef | null {
  const url = urlOf(text.trim(), ["https:", "http:"]);
  if (!url) return null;
  const parts = segmentsOf(url);
  if (!parts) return null;
  if (url.hostname === T3_APP_HOST) {
    // The hosted page: https only, on its own port, and only its thread route.
    if (url.protocol !== "https:" || url.port) return null;
    if (parts.length === 3 && parts[0] === "threads") return refOf(parts[1], parts[2]);
    return null;
  }
  // A page an upstream server serves: always on a port of its own.
  if (!url.port) return null;
  if (parts.length === 2) return refOf(parts[0], parts[1]);
  if (parts.length === 4 && parts[0] === "linked" && environmentIdOf(parts[1])) return refOf(parts[2], parts[3]);
  return null;
}

/** dummyPlane's own link: `dummyplane://open/threads/<environmentId>/<threadId>`; nothing after it is read. */
function parseOwnLink(url: URL): T3ThreadRef | null {
  const parts = segmentsOf(url);
  return parts?.length === 3 && parts[0] === "threads" ? refOf(parts[1], parts[2]) : null;
}

/** A link from outside: dummyPlane's own, or `dummyplane://open?url=<upstream link>`. Every other parameter is ignored; nested hand-offs are refused. */
export function parseOpenLink(text: string): T3ThreadRef | null {
  const url = urlOf(text.trim(), ["dummyplane:"]);
  // `dummyplane://open?…` parses with host "open" in WHATWG URLs; some programs drop the slashes.
  if (!url || !(url.host === "open" || (url.host === "" && url.pathname.replace(/^\/+/, "") === "open"))) return null;
  if (url.host === "open" && url.pathname !== "" && url.pathname !== "/") return parseOwnLink(url);
  const inner = url.searchParams.getAll("url");
  if (inner.length !== 1) return null;
  return parseT3Link(inner[0]!);
}

/** Either form. */
export const parseLink = (text: string): T3ThreadRef | null => parseOpenLink(text) ?? parseT3Link(text);

/** The first upstream thread link in `text` (a paste may hold words around it), or null. */
export function findT3Link(text: string): { link: string; ref: T3ThreadRef } | null {
  if (text.length > 20_000) return null;
  for (const match of text.matchAll(/(?:https?|dummyplane):\/\/[^\s<>"'`)\]]+/gi)) {
    const ref = parseLink(match[0]);
    if (ref) return { link: match[0], ref };
  }
  return null;
}

/** The link dummyPlane gives for a thread, here and in the Chat view (t3/links.mjs): never one to upstream's site. */
export const threadLink = ({ environmentId, threadId }: T3ThreadRef): string =>
  `dummyplane://open/threads/${environmentId}/${encodeURIComponent(threadId).replace(/%3A/g, ":")}`;

/** Upstream's own form of it, which `openLinkOf` hands over; never given to the person. */
export const t3ThreadLink = ({ environmentId, threadId }: T3ThreadRef): string =>
  `https://${T3_APP_HOST}/threads/${environmentId}/${encodeURIComponent(threadId).replace(/%3A/g, ":")}`;

/** The same thread, handed to dummyPlane from outside it. */
export const openLinkOf = (ref: T3ThreadRef): string => `dummyplane://open?url=${encodeURIComponent(t3ThreadLink(ref))}`;
