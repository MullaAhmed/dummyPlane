import { CAPTURE_ENGINEER_ID } from "@/agentPresets/templates/captureEngineer";
import { CARD_WRITER_ID } from "@/agentPresets/templates/cardWriter";
import { DESIGN_AUDIT_SKILLS, designAuditorId, designAuditorName } from "@/agentPresets/templates/designAuditors";
import { FINDINGS_SUMMARISER_ID } from "@/agentPresets/templates/findingsSummariser";
import { HARNESS_ENGINEER_ID } from "@/agentPresets/templates/harnessEngineer";
import { SKILL_SCOUT_ID } from "@/agentPresets/templates/skillScout";
import { UX_AUDITOR_ID } from "@/agentPresets/templates/uxAuditor";
import type { FleetRoleTemplate, FleetTypeTemplate } from "../types";
import { fleetTypeTemplatesMessages } from "./messages";

/**
 * Design audit (docs/design/fleets.md, "Design audit, the first specialised type"), packaged from the third design audit
 * Design Pass ran: its roles (ROLES.md), its brief, capture brief and rules, made generic for any repo with an interface.
 *
 * - Harness and captures outside the repo, in the type's scratch folder (`{tmp}/design-audit/{mission}`), which dummyPlane
 *   makes at the go-ahead and grants every agent of the mission with `--add-dir`: they are large, and nobody keeps them.
 *   The reports are committed.
 * - The audited source is each agent's worktree: every worktree starts from the commit of the go-ahead, and only
 *   reports are merged after it, so an auditor reads the code that was captured. No pinned worktree.
 * - The auditors' isolation gate is their presets (one design skill each). Report writers share a worktree per role
 *   and never commit; the harness engineer and the scout write nothing in the repo.
 * - Journey engineers at most two at once: Chrome ran the machine out of memory twice in the audits. The harness's slot
 *   queue is what holds Chrome to two, the interactions and bundle engineer's runs included.
 * - Budgets as targets: a harness and a capture take as long as the app's surfaces do. Planned by phase: the auditors
 *   cannot be planned before the bundle exists, nor the cards before the summary.
 * - Not for a night: nothing is captured before the user says the spike is their app.
 */

const HARNESS = "Harness engineer";
const SCOUT = "Skill scout";
const JOURNEY = "Journey engineer";
const BUNDLE = "Interactions and bundle engineer";
const UX = "UX auditor";
const SUMMARISER = "Summariser";
const CARDS = "Card writer";
const AUDITORS = DESIGN_AUDIT_SKILLS.map(designAuditorName);

const PLAYBOOK = `Design audit: a rendered, multi-skill design and UX audit. The app runs outside the real app in a harness, whole user stories are captured in it, one auditor per design skill and one UX auditor judge the same captures independently, a summariser merges their reports, and the fixes the user agrees to become cards. No agent changes the app's code: the mission's commits are reports, under the reports folder.

Ask first (the Fleet, before the first plan):
- The lenses: for example micro-interactions, text hierarchy, text sizes, icons, too much text.
- The stories: a person, a goal, from the first screen to the goal met. Propose them from the app and its docs; the user cuts and adds.
- The design skills, one auditor each (unslop, emil-design-eng, impeccable, frontend-design, design-taste-frontend), and whether the UX auditor (ux-audit) walks the stories. Call installed_extras: a chosen skill that is not listed is the skill scout's.
- The settled design decisions the auditors must not argue again, and the project's design rules (a design-system doc), if any.
- Whether a harness from an earlier audit is reused, and where it is.
- Nothing about the scratch folder: the type gives it. dummyPlane makes it at the go-ahead, outside the repo and one per mission, grants every agent of the mission access to it, and names it in every brief; the block after your instructions says where it is.

Phases:
1. Harness. The harness engineer builds the harness in the scratch folder from its worktree's commit and runs a spike, one screen of each story, which it shows with show_output; it hands on the harness's README. The skill scout runs only when a chosen skill is not installed: it vets candidates in the scratch folder, prepares a copy and installs nothing.
2. Capture. One journey engineer per story, or per pair of short stories: every step's frame, its text and icons, the states of each new surface, the motion of each transition, the key steps in every theme and at a small size; each writes its journey's report. The interactions and bundle engineer records the atlas of control families meanwhile, then, in a task that waits for every journey, builds the bundle's index and its roll-ups (text sizes, words per screen, icons): the auditors start from it.
3. Audit. Each auditor holds its one skill and nothing else, so that the skills can be compared; the UX auditor walks every story end to end. Each reads the bundle and its worktree's source and writes one report, without reading the others' first.
4. Summary. The summariser merges the reports (agreement, scores per lens and per story, root causes, copy cuts, an order of work, the decisions for the user), writes SUMMARY.md and shows it with show_output.
5. Cards. The card writer turns each fix the user agreed to into a card with its agent setup, in CARDS.md, and gives the same cards in its report.

Gates:
1. The plan and its cost: the Fleet's plan, approved by the user before anything starts.
2. The spike: once Harness settled, the Fleet asks "is this your app?", naming the spike's frames from the harness engineer's report (its output shows them), then proposes Capture's tasks: their approval is the yes. Nothing is captured before it.
3. When a skill was missing: which of the scout's candidates the user copies into the project's .claude/skills folder (the scout prepared the copy), or whether the audit goes without that skill. Only the user installs it; the auditors start after, so that their worktrees get it.
4. Which fixes of the summary become cards.

Worktrees: the journey engineers, the interactions and bundle engineer, the auditors, the summariser and the card writer share a worktree with their role's agents of the phase and never commit: dummyPlane commits what they wrote once the last of them reported. Each brief says so, with the reports folder and the scratch folder.

Done: every report merged under the reports folder, the summary shown, CARDS.md written; then the Manager calls land. Once the board is finished, the Fleet opens a board beside itself with open_board ("Fixes · <mission>"), the card writer's cards in the order of work: it holds later work, not this mission's, and the user plans a fix mission from its column. The Fleet tells the user where the scratch folder is and what it holds: theirs to delete. Nothing is left running: no server, no Chrome, no node. Not for an overnight run: the spike needs the user's yes.`;

const auditorRoles: FleetRoleTemplate[] = DESIGN_AUDIT_SKILLS.map((skill) => ({
  name: designAuditorName(skill),
  description: `Audits the captured stories through ${skill} alone, by its own method, and writes one report: findings with evidence, a scorecard, copy cuts, a change plan.`,
  presetTemplateId: designAuditorId(skill),
  level: "eleve",
  maxAtOnce: 1,
  isolation: "shared",
}));

export const designAuditTemplate: FleetTypeTemplate = {
  id: "design-audit",
  description: () => fleetTypeTemplatesMessages.lines.designAudit,
  type: {
    name: "Design audit",
    playbook: PLAYBOOK,
    roles: [
      {
        name: HARNESS,
        description: "Builds the rendered harness in the scratch folder (a static build, the backend faked, headless Chrome, a slot queue) and runs the spike the user approves.",
        presetTemplateId: HARNESS_ENGINEER_ID,
        level: "eleve",
        maxAtOnce: 1,
        isolation: "own",
      },
      {
        name: SCOUT,
        description: "Only when a chosen skill is not installed: finds and vets candidates, prepares a copy in the scratch folder, and installs nothing.",
        presetTemplateId: SKILL_SCOUT_ID,
        level: "moyen",
        maxAtOnce: 1,
        isolation: "own",
      },
      {
        name: JOURNEY,
        description: "Captures one story (or two short ones) in the harness, step by step, with text, icons, states and motion, and writes the journey's report.",
        presetTemplateId: CAPTURE_ENGINEER_ID,
        level: "moyen",
        maxAtOnce: 2,
        isolation: "shared",
      },
      {
        name: BUNDLE,
        description: "Captures the atlas of control families, then, once every journey reported, builds the bundle's index and roll-ups the auditors start from.",
        presetTemplateId: CAPTURE_ENGINEER_ID,
        level: "moyen",
        maxAtOnce: 1,
        isolation: "shared",
      },
      ...auditorRoles,
      {
        name: UX,
        description: "Walks every story end to end with ux-audit, as a flow audit per story, and writes one report: a story map, walkthroughs, findings, scores per story.",
        presetTemplateId: UX_AUDITOR_ID,
        level: "eleve",
        maxAtOnce: 1,
        isolation: "shared",
      },
      {
        name: SUMMARISER,
        description: "Merges the auditors' reports into SUMMARY.md (agreement, scores, root causes, order of work, the user's decisions) and shows it.",
        presetTemplateId: FINDINGS_SUMMARISER_ID,
        level: "eleve",
        maxAtOnce: 1,
        isolation: "shared",
      },
      {
        name: CARDS,
        description: "Turns each fix the user agreed to into a card with its agent setup, in CARDS.md and in its report, for the Fleet's fixes board.",
        presetTemplateId: CARD_WRITER_ID,
        level: "moyen",
        maxAtOnce: 1,
        isolation: "shared",
      },
    ],
    phases: [
      {
        title: "Harness",
        goal: "The harness built in the scratch folder and proved by a spike of each story; it hands the harness's README and the spike on. The scout vets a missing skill's candidates.",
        roles: [HARNESS, SCOUT],
        gate: "Do the lenses, stories, skills, agents, levels and budgets of this plan suit you?",
      },
      {
        title: "Capture",
        goal: "Every story captured with its text, icons, states and motion, a report per journey, then the bundle's index and roll-ups: what the auditors read.",
        roles: [JOURNEY, BUNDLE],
        gate: "Here is the spike: is this your app?",
      },
      {
        title: "Audit",
        goal: "One report per design skill and one UX report, each written alone from the same bundle and source.",
        roles: [...AUDITORS, UX],
        gate: "Which skills audit, one auditor each? If one was missing: did you install the scout's pick in the project's .claude/skills folder, or does the audit go without it?",
      },
      {
        title: "Summary",
        goal: "The reports merged into SUMMARY.md and shown: the order of work and the decisions the user makes at the next gate.",
        roles: [SUMMARISER],
        gate: "",
      },
      {
        title: "Cards",
        goal: "Each agreed fix a card with its agent setup, in CARDS.md and in the card writer's report, from which the Fleet opens the fixes board.",
        roles: [CARDS],
        gate: "Which fixes of the summary become cards?",
      },
    ],
    switches: { budgets: "targets", planApproval: "phase" },
    maxActive: 6,
    reportsFolder: "docs/audits/{mission}",
    scratchFolder: "{tmp}/design-audit/{mission}",
  },
};
