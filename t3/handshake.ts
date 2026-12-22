// How the Chat view's page learns who frames it (used by t3/bridge.ts). Both checks are the page's own: what its own
// server wrote into it, and the origin the browser stamps on a message. Nothing here is the framer's to set: a referrer
// is (and the iframe's no-referrer empties it), a URL fragment is.

/**
 * The origins the app runs on, as the proxy wrote them into this page (`<meta name="dp-app-origins">`,
 * src-tauri/src/chat_client/proxy.rs `with_app_origins`): the same list as its frame-ancestors. None when it wrote none.
 */
export function appOrigins(doc: Document): string[] {
  const listed = doc.querySelector<HTMLMetaElement>('meta[name="dp-app-origins"]')?.content ?? "";
  return listed.split(/\s+/).filter((origin) => /^[a-z][a-z0-9+.-]*:\/\/[^\s/*]+$/i.test(origin));
}

/**
 * The parent's origin, from its answer to the page's hello: a message from the parent window itself, `{ dp: "hello" }`,
 * whose origin (stamped by the browser) is one of the app's. Null for any other message, sender or origin.
 */
export function parentOriginOf(event: { source: unknown; origin: string; data: unknown }, parent: unknown, allowed: readonly string[]): string | null {
  const data = event.data as { dp?: unknown } | null;
  if (event.source !== parent || !data || typeof data !== "object" || data.dp !== "hello") return null;
  return allowed.includes(event.origin) ? event.origin : null;
}
