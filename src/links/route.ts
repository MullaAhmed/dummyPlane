import { parseLink, type T3ThreadRef } from "./t3Link";

/** Opens the thread `ref` names, that the link `url` was read as. */
type OpenThread = (ref: T3ThreadRef, url: string) => void;
let open: OpenThread | null = null;

/** Says how this page opens a thread: dummyPlane's window (`./openRoute`), or a browser that follows it (`@/follower/links`). */
export function setThreadOpener(opener: OpenThread | null) {
  open = opener;
}

/**
 * Where a clicked link goes, for the openers of text that is not the person's (a chat's or an output's words, a
 * terminal, the browser pane): an upstream thread link opens its thread in dummyPlane, as one from outside (the person is asked
 * before a conversation is brought in); true then, and the caller opens nothing. Light on purpose: the parser only,
 * what opens one is given by the page.
 */
export function routeThreadLink(url: string): boolean {
  const ref = parseLink(url);
  if (!ref || !open) return false;
  open(ref, url);
  return true;
}
