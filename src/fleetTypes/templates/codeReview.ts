import { CARD_WRITER_ID } from "@/agentPresets/templates/cardWriter";
import { FINDINGS_SUMMARISER_ID } from "@/agentPresets/templates/findingsSummariser";
import { FIX_VERIFIER_ID } from "@/agentPresets/templates/fixVerifier";
import { FIXER_ID } from "@/agentPresets/templates/fixer";
import { reviewerId } from "@/agentPresets/templates/reviewers";
import type { FleetTypeTemplate } from "../types";
import { fleetTypeTemplatesMessages } from "./messages";

/**
 * Code review (docs/design/fleets.md, "Code review"): one adversarial reviewer per lens, each on a preset of its own,
 * reading the same change; a summariser merges and deduplicates; the agreed findings become cards; an optional fix wave
 * takes the cards the user picks.
 *
 * - Reports committed under docs/reviews/<mission>: the review is the mission's product, merged and landed like code,
 *   or discarded with the mission.
 * - No cap on a lens: a large change is split by folder, one reviewer per lens per part; Max active agents bounds them.
 * - The fix wave reuses the Bug sweep's fixer and verifier.
 */

const CORRECTNESS = "Correctness reviewer";
const SECURITY = "Security reviewer";
const TESTS = "Tests reviewer";
const COPY = "Copy and i18n reviewer";
const PERFORMANCE = "Performance reviewer";
const SUMMARISER = "Summariser";
const CARDS = "Card writer";
const FIXER = "Fixer";
const VERIFIER = "Verifier";

const PLAYBOOK = `Code review: one adversarial reviewer per lens reads the same change, a summariser merges their findings, the findings the user agrees to become cards, and an optional fix wave takes the cards the user picks.

Ask first (the Fleet, before the first plan): what to review (a commit range, a branch against its base, a pull request by its number, or a folder for a review of existing code) and which lenses (correctness, security, tests, copy and i18n, performance). Leave out a lens the change cannot touch, and say so: a change no person reads a word of needs no copy review. Read the change's size first: a large one is split by folder, one reviewer per lens per part. Every reviewer's brief gives the same scope, word for word, and the base it is read against.

Phases:
1. Review. Each reviewer writes one report: findings ranked (blocking, should fix, nit), each with its file and line, what goes wrong, a concrete input or scenario and the fix, then the suspicions apart. Reviewers never change the code under review.
2. Summary. The summariser merges the reports: one entry per problem with every lens that found it, the claims checked where reports disagree, an order of work and the decisions for the user. It writes SUMMARY.md and shows it with show_output.
3. Cards. The card writer turns each agreed finding into a card with its agent setup, in CARDS.md, and gives the same cards in its report. The Fleet then puts them on the mission's board with add_board_card, in a column of their own ("Fixes", made with add_board_column): the record that outlives the mission, and the list the user picks from. It opens no board of its own (open_board is refused while the mission's board is wired to it), and it queues none of them with add_tasks, which would start them.
4. Fix, only when the user picks cards. For each picked card a Fixer task (a failing test first, then the smallest fix), then a Verifier task that waits for it; a rejected fix is reworked or reverted, as in a bug sweep, never left. Once the board is finished, the Fleet moves the fixed cards to Done on the mission's board.

Gates:
1. The plan: the scope, the lenses and the reviewers' split, approved by the user.
2. Before Cards: which findings become cards, from the summary's order of work.
3. Before Fix: which cards are fixed now, if any. None ends the mission after the cards.

Worktrees: the reviewers, the summariser and the card writer share a worktree with their role's agents of the phase and never commit: dummyPlane commits what they wrote once the last of them reported. Each brief says so, with the reports folder. Fixers and verifiers have their own; fixers commit.

Done: the reports and the summary merged under the reports folder, the cards on the board, every picked fix verified and the suite green; then the Manager calls land.`;

export const codeReviewTemplate: FleetTypeTemplate = {
  id: "code-review",
  description: () => fleetTypeTemplatesMessages.lines.codeReview,
  type: {
    name: "Code review",
    playbook: PLAYBOOK,
    roles: [
      {
        name: CORRECTNESS,
        description: "Tries to break the change: edge cases, state and races, broken contracts, leaked resources; each finding with an input that shows it.",
        presetTemplateId: reviewerId("correctness"),
        level: "eleve",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: SECURITY,
        description: "Follows every outside input the change touches to a shell, a path, a query or a secret, and checks its boundaries and new dependencies.",
        presetTemplateId: reviewerId("security"),
        level: "eleve",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: TESTS,
        description: "Checks the change's tests would fail if it broke: untested behaviour, assertions that cannot fail, loosened or skipped tests, flakiness.",
        presetTemplateId: reviewerId("tests"),
        level: "moyen",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: COPY,
        description: "Reads every word the change shows a person: where it is kept, every locale, the project's voice and terms, length, plurals, accessible names.",
        presetTemplateId: reviewerId("copy"),
        level: "moyen",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: PERFORMANCE,
        description: "Looks for the change's cost on hot paths: repeated work, blocking waits, unbounded memory, a heavier bundle; measured where it can.",
        presetTemplateId: reviewerId("performance"),
        level: "moyen",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: SUMMARISER,
        description: "Merges the lens reports into SUMMARY.md: one entry per problem, the disputed claims checked, an order of work, the user's decisions; shows it.",
        presetTemplateId: FINDINGS_SUMMARISER_ID,
        level: "eleve",
        maxAtOnce: 1,
        isolation: "shared",
      },
      {
        name: CARDS,
        description: "Turns each agreed finding into a card with its agent setup, in CARDS.md and in its report, for the Fleet's fixes board.",
        presetTemplateId: CARD_WRITER_ID,
        level: "moyen",
        maxAtOnce: 1,
        isolation: "shared",
      },
      {
        name: FIXER,
        description: "Fixes one picked card: commits a test that fails for its reason, then the smallest fix, with the whole suite green.",
        presetTemplateId: FIXER_ID,
        level: "moyen",
        maxAtOnce: null,
        isolation: "own",
      },
      {
        name: VERIFIER,
        description: "Checks one fix it did not write: the test fails without it and passes with it, and no test was loosened. Accepts or rejects.",
        presetTemplateId: FIX_VERIFIER_ID,
        level: "moyen",
        maxAtOnce: null,
        isolation: "own",
      },
    ],
    phases: [
      {
        title: "Review",
        goal: "One report per lens (and per part of a large change), findings ranked with an input that shows each.",
        roles: [CORRECTNESS, SECURITY, TESTS, COPY, PERFORMANCE],
        gate: "Do the scope, the lenses, the reviewers' split, levels and budgets of this plan suit you?",
      },
      {
        title: "Summary",
        goal: "The lens reports merged into SUMMARY.md and shown: the order of work the user picks cards from.",
        roles: [SUMMARISER],
        gate: "",
      },
      {
        title: "Cards",
        goal: "Each agreed finding a card with its agent setup, in CARDS.md and in the card writer's report, from which the Fleet puts the fixes on the mission's board.",
        roles: [CARDS],
        gate: "Which findings of the summary become cards?",
      },
      {
        title: "Fix",
        goal: "Each picked card fixed test first and checked by a verifier; a rejected fix reworked or reverted; the suite green.",
        roles: [FIXER, VERIFIER],
        gate: "Which cards are fixed now, if any? None ends the mission after the cards.",
      },
    ],
    switches: { budgets: "enforced", planApproval: "phase" },
    maxActive: 5,
    reportsFolder: "docs/reviews/{mission}",
    scratchFolder: "",
  },
};
