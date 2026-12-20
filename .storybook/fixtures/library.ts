/*
 * The Library's scene: one item of each kind and each standing, and what Rust would answer. Its commands are named here,
 * outside src, where `reach.test.ts` wants them named in library/ipc.ts alone.
 */
import { libraryItem } from "@/library/testItem";
import type { ExportPreview, LibraryItem, Notes, SharePreview } from "@/library/types";
import { seedPresets, examplePresets, preset } from "./presets";
import { exampleProjects } from "./projects";
import { PROJECT_ID } from "./names";
import { pluginsIpc, seedFleetTypes } from "./settings";
import type { IpcAnswers } from "../mocks/ipc";
import type { Fixtures } from "./index";

const skill = libraryItem("skill", "release-notes", {
  name: "release-notes",
  description: "Use when cutting a release: write the notes from the merged commits",
  content: "---\nname: release-notes\ndescription: Use when cutting a release\n---\n\n## Steps\n\n1. Read the commits since the last tag\n2. Group them: features, fixes, the rest\n",
  parts: [{ what: "item", name: "release-notes", path: ".dummyplane/skills/release-notes", digest: "", files: ["SKILL.md", "scripts/notes.mjs"] }],
});

const reviewer = libraryItem("preset", "design-reviewer", {
  name: "Design reviewer",
  description: "Reviews a UI change against the design rules",
  content: preset("shared:preset:design-reviewer", "Design reviewer", {
    model: "claude-opus-5-5",
    skills: ["dummyplane:release-notes", "ux-audit"],
    instructions: "Check the change against docs/design-system.md.\nName each break with its file and line.\nSay plainly when nothing is wrong.",
  }),
  parts: [
    { what: "item", name: "Design reviewer", path: ".dummyplane/library/presets/design-reviewer.json", digest: "", files: [] },
    { what: "library", name: "release-notes", path: ".dummyplane/skills/release-notes", digest: "", files: ["SKILL.md", "scripts/notes.mjs"] },
  ],
  with: [{ kind: "skill", key: "release-notes", name: "release-notes" }],
  needs: [{ kind: "skill", name: "ux-audit", here: true }],
});

const release = libraryItem("preset", "release-helper", {
  name: "Release helper",
  description: "Cuts a release and checks it",
  content: preset("shared:preset:release-helper", "Release helper", { instructions: "Cut the release the way the notes skill says." }),
  parts: [
    { what: "item", name: "Release helper", path: ".dummyplane/library/presets/release-helper.json", digest: "", files: [] },
    { what: "server", name: "tracker", path: ".mcp.json", digest: "", files: [] },
    { what: "program", name: "scripts/release.mjs", path: "scripts/release.mjs", digest: "", files: [] },
  ],
  missingItems: [{ kind: "skill", key: "changelog" }],
  missingValues: [{ server: "tracker", name: "TRACKER_TOKEN" }],
  needs: [
    { kind: "plugin", name: "release-bot@example-plugins", here: false },
    { kind: "mcpServer", name: "docs-search", here: true },
    { kind: "subagent", name: "verifier", here: null },
  ],
});

const broken = libraryItem("preset", "old-checker", {
  name: "Old checker",
  description: "Checks the docs",
  fingerprint: null,
  held: { why: "newer", subject: "" },
});

const plugin = libraryItem("plugin", "design-kit-example-plugins", {
  name: "design-kit@example-plugins",
  description: "Design review skills and a screenshot server",
  content: { plugin: "design-kit@example-plugins", marketplace: "https://github.com/example/plugins", release: "1.4.0", description: "" },
  installed: "1.2.0",
  parts: [{ what: "item", name: "design-kit", path: ".dummyplane/library/plugins/design-kit-example-plugins.json", digest: "", files: [] }],
});

const audit = libraryItem("fleet", "design-audit", {
  name: "Design audit",
  description: "One reviewer per lens, then one list of fixes",
  content: {
    id: "shared:fleet:design-audit",
    name: "Design audit",
    description: "One reviewer per lens, then one list of fixes",
    playbook: "",
    roles: [
      { name: "Reviewer", description: "Reads one screen against the design rules", presetId: "shared:preset:design-reviewer", level: "eleve", maxAtOnce: null, isolation: "shared" },
      { name: "Fixer", description: "Fixes one finding, test first", presetId: null, level: "moyen", maxAtOnce: 2, isolation: "own" },
    ],
    phases: [],
    switches: { budgets: "enforced", planApproval: "whole" },
    maxActive: null,
    reportsFolder: "",
    scratchFolder: "",
    templateId: null,
  },
  parts: [
    { what: "item", name: "Design audit", path: ".dummyplane/library/fleets/design-audit.json", digest: "", files: [] },
    { what: "library", name: "Design reviewer", path: ".dummyplane/library/presets/design-reviewer.json", digest: "", files: [] },
  ],
  with: [
    { kind: "preset", key: "design-reviewer", name: "Design reviewer" },
    { kind: "skill", key: "release-notes", name: "release-notes" },
  ],
});

export const LIBRARY_ITEMS: LibraryItem[] = [plugin, skill, reviewer, release, broken, audit];

const none: Notes = { leftOut: [], refused: [], warned: [], needs: [] };
const about = (what: Notes["refused"][number]["what"], place: string) => ({ what, place, item: { kind: "preset" as const, key: "default" } });

export const SHARE_PREVIEW: SharePreview = {
  text: '{\n  "format": "dummyplane.preset",\n  "version": 1,\n  "name": "Default",\n  "agent": "claude",\n  "model": "opus",\n  "instructions": "Work in small commits. Say plainly when a step was skipped."\n}\n',
  notes: {
    ...none,
    leftOut: [about("value", "server docs-search, API_KEY")],
    warned: [about("localPath", "instructions")],
    needs: [about("outside", "skill code-review"), about("outside", "server docs-search")],
  },
};

export const REFUSED: SharePreview = { text: null, notes: { ...none, refused: [about("secret", "server docs-search, argument 3"), about("folder", "scratchFolder")] } };

const EXPORT: ExportPreview = {
  items: [
    { kind: "fleet", key: "design-audit" },
    { kind: "preset", key: "design-reviewer" },
    { kind: "skill", key: "release-notes" },
  ],
  notes: { ...none, needs: [about("outside", "skill ux-audit")] },
  size: 6140,
};

/** What Rust answers the Library's screen. */
export function libraryIpc(more: { items?: LibraryItem[]; share?: SharePreview } = {}): IpcAnswers {
  return {
    ...pluginsIpc(),
    library_list: more.items ?? LIBRARY_ITEMS,
    library_share_preview: more.share ?? SHARE_PREVIEW,
    library_share: { status: "saved", item: null, notes: none },
    library_unshare: true,
    library_export_preview: EXPORT,
    library_export: EXPORT,
  };
}

/** The Library of the example project, with presets and fleet types of one's own. */
export function libraryWorld(ipc: IpcAnswers = libraryIpc()): Fixtures {
  return {
    projects: exampleProjects(),
    ipc,
    apply: () => {
      seedPresets(examplePresets(), PROJECT_ID);
      seedFleetTypes();
    },
  };
}
