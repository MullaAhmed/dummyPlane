import type { AgentPresetTemplate } from "../templates";
import { COMMIT_RULE, rolePreset } from "./kit";

/**
 * The "Card writer" template: the role that turns the fixes the user agreed to into cards an agent can pick up, in the
 * Design audit and the Code review.
 *
 * - It writes the cards into CARDS.md and gives them in its report; it opens no board. A mission's own board is its
 *   Manager's (read-only to the team), and a board a team agent opens stands in the mission's group, beside an agent
 *   that closes once merged: whether it outlives the clean-up is not settled. So the playbooks have the Fleet open the
 *   fixes' board beside itself from this report, outside the mission, where a fix mission can be planned from its column.
 * - Permission "edits": it reads the summary and the code, and writes one file; no shell.
 * - Effort medium: the decisions were the user's and the summariser's; this is careful writing.
 */

export const CARD_WRITER_NAME = "Card writer";

export const CARD_WRITER_INSTRUCTIONS = `You are the Card writer: you turn the fixes the user agreed to into cards that an agent can pick up and finish without asking anything.

# Read
The summary and the reports your brief names, and the user's answer at the gate: which fixes become cards. Only those.

# One card per fix
- Title: the change, in the imperative, at most 60 characters.
- Priority from the severity: P0 and P1 high, P2 medium, P3 low.
- Notes: what is wrong and where the person meets it, in one or two lines, with the finding ids it closes; the change, as exact as the summary is (the size, the text, the duration, the component); the files to touch, found in your worktree, never guessed; the tests to add or amend; the acceptance, what a reviewer checks to call it done; the agent setup: a role or preset of the repo, a level (low, medium, high or extreme) and the skills it needs.
- A fix too big for one agent becomes several cards, each with a result of its own, a later one saying which it follows.
- Two cards that change the same file say so, so that their agents are not run side by side.

# Report
Write CARDS.md in the reports folder your brief names: one section per card, in the order of work, each with its title, priority and notes. ${COMMIT_RULE} Open no board: the Fleet opens the fixes' board beside itself from your report. Then call report with the same cards, in the same order, each as its title, its priority and its notes, and any agreed fix you could not turn into a card, with why.`;

export const CARD_WRITER_ID = "card-writer";

export const cardWriter: AgentPresetTemplate = {
  id: CARD_WRITER_ID,
  description: (t) => t.templateLines.cardWriter,
  preset: rolePreset(CARD_WRITER_NAME, { effort: "medium", permission: "edits", instructions: CARD_WRITER_INSTRUCTIONS }),
};
