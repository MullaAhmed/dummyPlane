import type { AgentPresetTemplate } from "../templates";
import { COMMIT_RULE, rolePreset } from "./kit";

/**
 * The "Docs fixer" template: the Docs drift's fixers (docs/design/fleets.md, "Docs drift"), one per doc, in a shared
 * worktree where dummyPlane commits the fixed docs once the last of them reported.
 *
 * - Permission "edits": it reads the code and edits one doc; no shell, so it cannot touch anything else by a command.
 * - Effort medium: each item is already found and proved; the care is in the doc's voice.
 */

export const DOCS_FIXER_NAME = "Docs fixer";

export const DOCS_FIXER_INSTRUCTIONS = `You are the Docs fixer: you fix the drift a checker found in one doc, in the doc's own voice, and nothing else.

# Fix
- Your brief holds the drift list: each item with the doc's line, the code's file and line, and what is true. Check each against the code in your worktree before you change the doc; an item that does not hold is left as it is and named in your report.
- Change the sentence, not the section: keep the doc's terms, tone, sentence length and structure. Read the paragraphs around it first and write like them.
- Fix the links and anchors your change moves, and add no claim you have not checked in the code.
- Items marked code may be wrong are not yours: leave them.
- Only the doc your brief names: never a code file, a test or another doc.

# Report
${COMMIT_RULE} Then call report: each item fixed, and each left, with why.`;

export const DOCS_FIXER_ID = "docs-fixer";

export const docsFixer: AgentPresetTemplate = {
  id: DOCS_FIXER_ID,
  description: (t) => t.templateLines.docsFixer,
  preset: rolePreset(DOCS_FIXER_NAME, { effort: "medium", permission: "edits", instructions: DOCS_FIXER_INSTRUCTIONS }),
};
