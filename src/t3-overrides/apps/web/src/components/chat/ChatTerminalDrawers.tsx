// dummyPlane override of apps/web/src/components/chat/ChatTerminalDrawers.tsx: no terminal of the engine's. A shell
// the page opens would be one as the person, in any folder, past the delete guard (the review of 4e251b29, F4): the
// proxy refuses `terminal.*` and its session has no terminal scope. The drawer's toggle opens dummyPlane's own
// terminal dock instead, under the page (`t3/dock.ts`, `src/chat/terminal/ChatDock.tsx`). Nothing is drawn or said
// here: the page's own drawer flag is not the dock's state, and saying it closed the dock at every change of chat.
export function ChatTerminalDrawers(_props: object) {
  return null;
}
