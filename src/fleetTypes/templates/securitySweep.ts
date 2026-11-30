import { FIX_VERIFIER_ID } from "@/agentPresets/templates/fixVerifier";
import { FIXER_ID } from "@/agentPresets/templates/fixer";
import { reviewerId } from "@/agentPresets/templates/reviewers";
import { THREAT_MODELLER_ID } from "@/agentPresets/templates/threatModeller";
import type { FleetTypeTemplate } from "../types";
import { fleetTypeTemplatesMessages } from "./messages";

/**
 * Security sweep (docs/design/fleets.md, "Security sweep"): a threat model of the surfaces, one reviewer per surface, a
 * patcher per confirmed finding, a verifier who did not patch it.
 *
 * - No reports folder: a report of holes not yet patched, committed and landed, is a disclosure once the branch is
 *   pushed. Findings travel in reports and show_output; only patches with their tests are committed. This departs from
 *   "reports are commits" on purpose.
 * - The surface reviewer is the Code review's security lens, given a surface instead of a diff; the patcher and the
 *   verifier are the Bug sweep's fixer and verifier, whose presets carry what a vulnerability adds.
 * - Patches at a high level: a fix at the wrong layer leaves the class open.
 */

const MODELLER = "Threat modeller";
const REVIEWER = "Surface reviewer";
const PATCHER = "Patcher";
const VERIFIER = "Verifier";

const PLAYBOOK = `Security sweep: a threat modeller maps where the code can be attacked, one reviewer per surface looks for real holes, a patcher fixes each confirmed one test first, and a verifier who did not patch it checks the patch. Findings stay out of the repository's files: they travel in reports and are shown with show_output, and only patches with their tests are committed. No report, brief or commit message holds a working exploit or a secret's value.

Ask first (the Fleet, before the first plan): the scope (the whole repo or some folders) and what is out of it (vendored code, fixtures); who the attacker is (anyone on the network, a file or a repository the user opens, another program on the machine); whether the dependency audit may use the network (npm audit, cargo audit, pip-audit and the like); and whether a finding may be fixed by upgrading or adding a dependency (by default it may not).

Phases:
1. Threat model. The threat modeller ranks the surfaces: the entry points that take outside input, what each can reach (a shell, the file system, the network, secrets), the boundary it crosses and the checks standing there. For a desktop app it always covers secrets, command and path injection, the IPC surface and the dependencies' advisories. It changes no file.
2. Review. One surface reviewer per surface, in the threat model's order, the surface's files and questions in its brief: each finding confirmed (the path from the input to the harm, the file and line of each hop), suspected (what would confirm it) or ruled out.
3. Patch. For each confirmed finding the user chose, a Patcher task (a test that fails for the hole, then the smallest fix at the boundary, for the whole class), then a Verifier task that waits for it and tries the attack's variants. A rejected patch is reworked or reverted, as in a bug sweep. A last Verifier task waits for every other and runs the whole suite on the mission's branch.

Gates:
1. The plan: the scope, the attacker, the network and the dependencies, approved by the user.
2. Before Review: which surfaces of the threat model are reviewed, and in what order. The Fleet shows the ranking with show_output.
3. Before Patch: which confirmed findings are patched now. The rest the user accepts or keeps for later: the Fleet shows them with show_output, never in a file.

Worktrees: the surface reviewers share a worktree and write nothing; the others have their own. Only the patchers commit.

Done: every chosen patch verified and the suite green on the mission's branch; then the Manager calls land. Nothing is pushed: whether a fix needs a coordinated disclosure before it is public is the user's call. The Fleet's summary lists, per surface, what was patched (with its tests), accepted, kept for later and ruled out.`;

export const securitySweepTemplate: FleetTypeTemplate = {
  id: "security-sweep",
  description: () => fleetTypeTemplatesMessages.lines.securitySweep,
  type: {
    name: "Security sweep",
    playbook: PLAYBOOK,
    roles: [
      {
        name: MODELLER,
        description: "Maps the entry points, what each reaches and the checks standing there, and ranks them into surfaces one reviewer each can cover.",
        presetTemplateId: THREAT_MODELLER_ID,
        level: "eleve",
        maxAtOnce: 1,
        isolation: "own",
      },
      {
        name: REVIEWER,
        description: "Reviews one surface as an attacker would: each finding confirmed with its path from the input to the harm, suspected, or ruled out.",
        presetTemplateId: reviewerId("security"),
        level: "eleve",
        maxAtOnce: null,
        isolation: "shared",
      },
      {
        name: PATCHER,
        description: "Patches one confirmed finding: a test that fails for the hole, then the smallest fix at the boundary, for the whole class.",
        presetTemplateId: FIXER_ID,
        level: "eleve",
        maxAtOnce: null,
        isolation: "own",
      },
      {
        name: VERIFIER,
        description: "Checks one patch it did not write: the test fails without it and passes with it, the attack's variants fail too, no test was loosened.",
        presetTemplateId: FIX_VERIFIER_ID,
        level: "eleve",
        maxAtOnce: null,
        isolation: "own",
      },
    ],
    phases: [
      {
        title: "Threat model",
        goal: "The surfaces ranked by impact and reach, each with its files and the questions its reviewer must answer.",
        roles: [MODELLER],
        gate: "Do the scope, the attacker, the network, the dependencies, the agents, levels and budgets of this plan suit you?",
      },
      {
        title: "Review",
        goal: "Each chosen surface reviewed: findings confirmed, suspected or ruled out, in reports only.",
        roles: [REVIEWER],
        gate: "Which surfaces of the threat model are reviewed, and in what order?",
      },
      {
        title: "Patch",
        goal: "Each chosen finding patched test first and checked by a verifier; a rejected patch reworked or reverted; the suite green.",
        roles: [PATCHER, VERIFIER],
        gate: "Which confirmed findings are patched now? The rest you accept or keep for later.",
      },
    ],
    switches: { budgets: "enforced", planApproval: "phase" },
    maxActive: 4,
    reportsFolder: "",
    scratchFolder: "",
  },
};
