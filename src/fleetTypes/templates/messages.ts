import { defineMessages } from "@/i18n";

/**
 * The ready-made fleet types' words (docs/design/fleets.md): one line each, the picker's and the added type's
 * description. Their names, playbooks, roles and phases are not here: a name is how an agent names the type, and a
 * playbook goes into a prompt, in English whatever the interface's language.
 */
export const fleetTypeTemplatesMessages = defineMessages({
  lines: {
    designAudit: "Audit by skill, fixes as cards",
    bugSweep: "One agent per bug: failing test, fix, independent check",
    codeReview: "One reviewer per lens reads the same change; findings become cards",
    securitySweep: "Attack surfaces mapped and reviewed; each hole patched test first",
    docsDrift: "Each doc's claims checked against the code; drift fixed",
  },
});
