import { defineMessages, plural } from "@/i18n";

/** What a browser is told of an act that is not done, and what the window says of one that is. */
export const actMessages = defineMessages({
  failed: "It could not be done on the PC",
  gone: "It is not on its canvas any more",
  terminalLater: "It works in a terminal: write to it on the PC for now",
  away: "Its chat cannot be reached now. Try again in a moment.",
  empty: "There is nothing to send",
  notSent: "It was not sent",
  givenUp: "It was given up on the PC",
  guarded: "It asks before a delete: that is answered on the PC",
  answered: "It was answered already",
  notItsAnswer: "These are not the answers it asked for",
  notTaken: "The answer did not reach it. Try again.",
  notWorking: "It is not at work",
  notRunning: "It is not running",
  notStopped: "It could not be stopped. Try again.",
  notPaused: "It is not paused",
  stopFirst: "It is at work, or was never started: stop it first",
  restarting: "It is starting again already",
  notRestarted: "It could not be started again. Try again.",
  worksNow: "It started to work meanwhile. Look at it, then close it again.",
  canvasGone: "Its canvas is closed",
  /** What was done, after the browser's name. */
  told: {
    message: "wrote to it",
    allowed: "allowed what it asked",
    denied: "denied what it asked",
    answered: "answered it",
    skipped: "let it go on without an answer",
    stopped: "stopped it",
    paused: "paused it",
    resumed: "had it go on",
    restarted: "restarted it",
    closed: (subAgents: number) => (subAgents > 0 ? `closed it and ${plural(subAgents, "sub-agent", "sub-agents")}` : "closed it"),
  },
});
