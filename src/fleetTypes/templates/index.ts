import type { FleetTypeTemplate } from "../types";
import { bugSweepTemplate } from "./bugSweep";
import { codeReviewTemplate } from "./codeReview";
import { designAuditTemplate } from "./designAudit";
import { docsDriftTemplate } from "./docsDrift";
import { securitySweepTemplate } from "./securitySweep";

/**
 * Ready-made fleet types (docs/design/fleets.md): what Settings › Fleet types' "New from template" offers. One file per
 * template in this folder, each listed here once. Generic is not a template: it is the fleet with no type.
 *
 * Each role names an agent preset template (src/agentPresets/templates.ts) by id; adding the type makes the presets the
 * repo lacks from them, or takes the repo's own of the same name.
 */
export const FLEET_TYPE_TEMPLATES: readonly FleetTypeTemplate[] = [designAuditTemplate, bugSweepTemplate, codeReviewTemplate, securitySweepTemplate, docsDriftTemplate];
