/**
 * One voice for a wait. An agent that waits for the person is said once beside its own card, and never not at all: this
 * table says which of the places that can say it does. What is apart from it stays as it is: the Windows notification of
 * a window left behind, and the marks that say an agent's state wherever it is listed (its card's edge, its row's dot).
 * - `card`: its question stands whole and uncovered on the canvas, with its answers (`@/shell/askInSight`);
 * - `notice`: the bottom-left notice (`@/shell/WaitingNotice`);
 * - `bell`: the bell of the right rail (`@/notifications/NotificationPanel`), where the notice would stand on a page's
 *   own rows, under a window, or over the card it names or any answers;
 * - `chatBar`: the Chat view, in the chat it shows or in its bar (`@/chat/side/SideBar`);
 * - `chip`: the title bar's chip (`@/shell/WaitingElsewhere`).
 */
export type WaitVoice = "card" | "notice" | "bell" | "chatBar" | "chip";

/** What the window shows, apart from the agent. */
export interface OnScreen {
  /** `code`: its tree of files stands in the notice's corner. `other`: a tab that is neither the canvas nor a page of rows (an output). */
  page: "canvas" | "chat" | "settings" | "memory" | "code" | "other";
  /** A window (the review, the branch's, the floating Settings page) lies over the notice's corner. */
  cornerCovered: boolean;
}

/** Who says the waits the canvas does not show: one answer for all of them. */
export function awayVoice({ page, cornerCovered }: OnScreen): Exclude<WaitVoice, "card" | "chip"> {
  if (page === "chat") return "chatBar";
  return page === "settings" || page === "memory" || page === "code" || cornerCovered ? "bell" : "notice";
}

/** The one place that says the wait of an agent. `here`: it is of the project on screen; `inSight`: its question is, whole. */
export function voiceOf(agent: { here: boolean; inSight: boolean }, screen: OnScreen): WaitVoice {
  if (!agent.here) return "chip";
  return screen.page === "canvas" && agent.inSight ? "card" : awayVoice(screen);
}
