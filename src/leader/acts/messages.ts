import { defineMessages } from "@/i18n";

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
  told: {
    message: (browser: string, agent: string) => `${browser} wrote to ${agent}`,
    allowed: (browser: string, agent: string) => `${browser} allowed what ${agent} asked`,
    denied: (browser: string, agent: string) => `${browser} denied what ${agent} asked`,
    answered: (browser: string, agent: string) => `${browser} answered ${agent}`,
    skipped: (browser: string, agent: string) => `${browser} let ${agent} go on without an answer`,
  },
});
