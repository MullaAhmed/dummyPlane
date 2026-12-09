import { DOCS_CHECKER_ID } from "@/agentPresets/templates/docsChecker";
import { DOCS_FIXER_ID } from "@/agentPresets/templates/docsFixer";
import type { FleetTypeTemplate } from "../types";
import { fleetTypeTemplatesMessages } from "./messages";

/**
 * Docs drift (docs/design/fleets.md, "Docs drift"): one checker per doc compares every claim with the code, a fixer per
 * doc fixes what drifted, a reviewer reads the fixed doc against the code once more.
 *
 * - The checker and the reviewer share a preset: the same check, once on the doc and once on its fix.
 * - A gate before Fix for what only the user knows: where doc and code disagree and the code may be the wrong one.
 * - No reports folder: the drift lists travel in the checkers' reports, copied into the fixers' briefs, and the fixed
 *   docs are the commits.
 */

const CHECKER = "Checker";
const FIXER = "Fixer";
const REVIEWER = "Reviewer";

const PLAYBOOK = `Docs drift: one checker per doc compares every claim with the code and lists what drifted, with the lines that prove it; a fixer per doc fixes it in the doc's own voice; a reviewer reads the fixed doc against the code once more.

Ask first (the Fleet, before the first plan): which docs (every Markdown file under docs and the README, or a list); which of them are specs, plans or decisions that describe what should be built (checked only for what they say is built, or left out); and which side wins when doc and code disagree (by default the code: the doc is fixed, and code that looks wrong is reported, never changed here). A long doc is split by section, one checker each.

Phases:
1. Check. Each checker lists its doc's checkable claims (names, paths, defaults, counts, commands, behaviours) and reports each true, drifted (the doc's line, the code's file and line, what the doc should say) or unchecked; the items where the code looks like the one that is wrong are marked apart. Checkers change no file.
2. Fix. One fixer per doc with drift, its checker's list copied into its brief by the Fleet: each item fixed in the doc's voice, nothing else rewritten, that doc only.
3. Review. One reviewer per fixed doc, its drift list in its brief: every item checked again, the fixed sections read whole. A doc it sends back gets a fixer again, then a reviewer. The last reviewer runs the project's tests that read docs, if it has any.

Gates:
1. The plan: the docs, their split and which side wins, approved by the user.
2. Before Fix: the items where the code may be wrong, one by one: is the doc or the code right? A doc item goes to its fixer. A code item becomes a card on the mission's board (the Fleet adds it with add_board_card, in a column of its own), for later work, never a docs fix; the Fleet opens no board for it (open_board is refused while the mission's board is wired to it) and queues none with add_tasks, which would start it.

Worktrees: the checkers, the fixers and the reviewers share a worktree with their role's agents of the phase and never commit: dummyPlane commits the fixed docs once the last fixer reported. Each brief says so.

Done: every drifted item fixed or with the user, every fixed doc reviewed clean, the project's tests green; then the Manager calls land. The Fleet's summary counts, per doc, the claims checked, drifted, fixed and left to the user.`;

export const docsDriftTemplate: FleetTypeTemplate = {
  id: "docs-drift",
  description: () => fleetTypeTemplatesMessages.lines.docsDrift,
  type: {
    name: "Docs drift",
    playbook: PLAYBOOK,
    roles: [
      {
        name: CHECKER,
        description: "Checks every claim of one doc (or one section) against the code and lists what drifted, with the doc's line and the code's line.",
        presetTemplateId: DOCS_CHECKER_ID,
        level: "moyen",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: FIXER,
        description: "Fixes the drift listed for one doc, in the doc's own voice, and nothing else.",
        presetTemplateId: DOCS_FIXER_ID,
        level: "moyen",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: REVIEWER,
        description: "Checks one fixed doc against the code once more: every listed item, and the fixed sections read whole.",
        presetTemplateId: DOCS_CHECKER_ID,
        level: "moyen",
        maxAtOnce: null,
        isolation: "shared",
      },
    ],
    phases: [
      {
        title: "Check",
        goal: "Each doc's claims checked: a drift list per doc, with the items where the code may be the one that is wrong apart.",
        roles: [CHECKER],
        gate: "Do the docs, their split, which side wins, the agents, levels and budgets of this plan suit you?",
      },
      {
        title: "Fix",
        goal: "Each doc with drift fixed in its own voice, from its checker's list.",
        roles: [FIXER],
        gate: "Where doc and code disagree and the code may be wrong: is the doc or the code right, item by item?",
      },
      {
        title: "Review",
        goal: "Each fixed doc read against the code again, one sent back fixed again, the project's tests green.",
        roles: [REVIEWER, FIXER],
        gate: "",
      },
    ],
    switches: { budgets: "enforced", planApproval: "phase" },
    maxActive: 5,
    reportsFolder: "",
    scratchFolder: "",
  },
};
