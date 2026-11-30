import { defineMessages } from "@/i18n";

/**
 * The ready-made fleet types' words (docs/design/fleets.md): one line each, the picker's and the added type's
 * description. Their names, playbooks, roles and phases are not here: a name is how an agent names the type, and a
 * playbook goes into a prompt, in English whatever the interface's language.
 */
export const fleetTypeTemplatesMessages = defineMessages({
  lines: {
    designAudit: "A rendered, multi-skill design and UX audit: whole stories captured, one auditor per design skill, the fixes as cards",
    bugSweep: "Bugs fixed one per agent: each reproduced as a failing test, fixed, then checked by a verifier who did not fix it",
    codeReview: "One adversarial reviewer per lens reads the same change; the findings are merged, become cards and may be fixed",
    securitySweep: "The attack surfaces mapped and reviewed one by one, each confirmed hole patched test first and checked by another agent",
    docsDrift: "Every claim of each doc checked against the code, what drifted fixed in the doc's voice, then read against the code again",
  },
});
