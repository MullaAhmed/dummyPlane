import { parseLink } from "./t3Link";

/**
 * Where a clicked link goes, for the openers of text that is not the person's (a chat's or an output's words, a
 * terminal, the browser pane): a T3 thread link opens its thread in dummyPlane, as one from outside (the person is asked
 * before a conversation is brought in); true then, and the caller opens nothing. Light on purpose: the parser only,
 * the engine's side loaded on a match.
 */
export function routeThreadLink(url: string): boolean {
  if (!parseLink(url)) return false;
  void import("./openLink").then(({ openLinkText }) => openLinkText(url, "outside"));
  return true;
}
