/**
 * Which Chat view the app shows. One switch, in code:
 * - "client": the chat engine's whole web client (MIT), built from its source at the engine's tag (t3/build.mjs) and rebranded,
 *   served by the app's own proxy and framed here (`./ChatClientWorkspace.tsx`);
 * - "own": the Chat view dummyPlane drew itself (`../ChatWorkspace.tsx`).
 * "client" falls back to "own" by itself when no client was built (`chat_client_available`).
 *
 * What the client still lacks stands in t3/README.md: the Library's question and the setup approval open over it, in the
 * app's own dialogs.
 */
export const CHAT_VIEW: "client" | "own" = "client";
