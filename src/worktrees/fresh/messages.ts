import { defineMessages } from "@/i18n";

/** A new chat in a worktree of its own, and the question before the project's commands run in it. */
export const freshMessages = defineMessages({
  menu: "New chat in a worktree…",
  title: "New chat in a worktree",
  body: "It works in a folder and on a branch of its own, apart from your files",
  about: "What is it for?",
  aboutHint: "Names the chat and its branch",
  example: "Fix the sign-in page",
  from: "Start from",
  branch: "Branch",
  branchesFailed: "The branches could not be read",
  make: "Make it",
  cancel: "Cancel",
  hide: "Keep going without this window",
  stages: {
    making: "Making the worktree",
    asking: "Waiting for your yes to the project's commands",
    running: "Running the project's commands",
    opening: "Opening the chat",
  },
  runningHint: "This can take a few minutes",
  failed: "The worktree could not be made",
  /** The worktree is there all the same: said first, then what did not go as wanted. */
  stands: (branch: string) => `The worktree is made, on ${branch}`,
  setup: {
    declined: "The project's commands did not run, as you said no",
    blocked: "The project's commands could not be read",
    stopped: "A command of the project failed",
  },
  openAnyway: "Open the chat there",
  leave: "Not now",
  ready: (branch: string) => `A chat is ready on ${branch}`,
  needsYou: (branch: string) => `The new worktree on ${branch} needs you`,
  look: "Look",
  open: "Open",
  openFailed: "The chat could not be opened there",
  approval: {
    title: "Run this project's commands?",
    body: (project: string) => `${project} runs these in each new worktree. They run on your PC, as you`,
    once: "You are asked again when one of them changes",
    hidden: (names: readonly string[]) => `They hold characters you cannot see: ${names.join(", ")}`,
    tooLong: "One of them is too long to show whole, so it cannot be approved",
    run: "Run",
    no: "Don't run",
  },
});
