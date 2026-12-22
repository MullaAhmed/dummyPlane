/**
 * Which Chat view the app shows. One switch, in code:
 * - "client": T3 Code's whole web client (MIT), built from its source at the engine's tag (t3/build.mjs) and rebranded,
 *   served by the app's own proxy and framed here (`./ChatClientWorkspace.tsx`);
 * - "own": the Chat view dummyPlane drew itself (`../ChatWorkspace.tsx`).
 * "client" falls back to "own" by itself when no client was built (`chat_client_available`).
 *
 * Off by default until the client shows everything the own view does (see t3/README.md, "What the client still
 * lacks"): its turns are gated, but the Library's question and the setup approval still open over the canvas rather than
 * inside it, and its Agent tab is not built yet.
 */
export const CHAT_VIEW: "client" | "own" = "own";
