import { defineMessages } from "@/i18n";

/** The texts of the panel beside the Chat view's conversation (./ChatSide.tsx) and of the bar over it (./SideBar.tsx). */
export const chatSideMessages = defineMessages({
  title: "Around the chat",
  tabs: { notes: "Notes", steps: "Steps", board: "Board", edit: "Edit" },
  /** On the bar: what a press opens; the Edit panel is named after its agent, as on the canvas. */
  open: { notes: "Show the notes", steps: "Show the steps", board: "Show the board" },
  close: "Close the panel",
  resize: "Resize the panel",
  /** On the board: room for its columns side by side, and back. */
  widen: "Widen the board",
  narrow: "Back to a narrow panel",
  /** On the button of an agent that waits for the person, when it says nothing of what it asks. */
  goAnswer: "Go and answer",
  /** The Chat view's "…" in the page's header: what the canvas shows around the agent. */
  more: "More actions",
  notes: {
    byAgent: (name: string) => (name ? `${name}'s note` : "The agent's note"),
    yours: "Your note",
    none: "No note on this chat yet",
    add: "Add a note",
  },
  steps: {
    /** Where the work stands, on the bar: the step under way, or how many are done. */
    at: (n: number, of: number) => `Step ${n} of ${of}`,
    done: (n: number, of: number) => `${n} of ${of} done`,
    failed: (count: number) => (count === 1 ? "1 failed" : `${count} failed`),
    none: "This agent has declared no steps",
    card: "Board card",
    report: "Last report",
  },
  board: {
    none: "No board is linked to this chat. Link one on the canvas, with + Link under its card.",
    pick: "Board shown",
    untitled: "Board",
  },
});
