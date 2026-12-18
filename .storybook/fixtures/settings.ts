/*
 * Fixtures of the settings area: the Settings page, agent presets, fleet types, plugins, skills, memory, notes and
 * suggestions. Only example names, everything invented. Import from "@sb/fixtures/settings".
 */
import { createElement, type ComponentType } from "react";
import { accountsStore } from "@/accounts/store";
import { presetProposalsStore, type PresetProposal } from "@/agentPresets/proposals";
import { PROJECT_ID } from "./names";
import { examplePresets, preset } from "./presets";
import { exampleProjects } from "./projects";
import { fleetTypesStore } from "@/fleetTypes/store";
import type { FleetType } from "@/fleetTypes/types";
import type { ClaudeExtensions, ExtensionItem } from "@/ipc/claudeExtensions";
import type { Fact } from "@/memory/ipc";
import type { Note } from "@/notes/ipc";
import type { AvailablePlugin, Marketplace, PluginsList } from "@/plugins/ipc";
import type { OpenedSkill, ProjectSkill } from "@/skills/types";
import { forgetNotesSessions } from "@/notes/notesSession";
import { dropUnsavedSkill } from "@/skills/unsavedSkill";
import { suggestionsStore } from "@/suggestions/store";
import type { Suggestion } from "@/suggestions/types";
import type { Fixtures } from "./index";
import type { IpcAnswers } from "../mocks/ipc";
import { GROUP_COLUMNS } from "@/settings/parts";
import { cn } from "@/lib/utils";

/* ---------------------------------------------------------------------------------------------------------- frames */

const PANEL = "dp-glass-strong flex min-w-0 flex-col overflow-hidden rounded-xl text-dp-text";

/** A decorator for what fills the Settings page's right side (a "full" section, a list beside a page): a panel of a set height. */
export const inPane =
  (height = 720, width?: number) =>
  (Story: ComponentType) =>
    createElement("section", { className: PANEL, style: { height, width } }, createElement(Story));

/** A decorator for a "form" section's groups: the page's columns, in the page's padding. */
export const inForm = (Story: ComponentType) => createElement("section", { className: PANEL }, createElement("div", { className: cn(GROUP_COLUMNS, "px-6 pt-5 pb-2") }, createElement(Story)));

/** A decorator for one card or one row group: a panel as wide as asked. */
export const inCard =
  (width = 640) =>
  (Story: ComponentType) =>
    createElement("section", { className: cn(PANEL, "p-4"), style: { maxWidth: width } }, createElement(Story));

/* ------------------------------------------------------------------------------------------------------ extensions */

const item = (id: string, patch: Partial<ExtensionItem> = {}): ExtensionItem => ({ id, name: id, source: "user", enabled: true, ...patch });

/** What Claude Code finds in the example folder: everything `examplePresets()` names, and a few more. */
export function exampleExtensions(): ClaudeExtensions {
  return {
    skills: [
      item("code-review", { description: "Review the current diff for bugs.", source: "user" }),
      item("dummyindex", { description: "Index a codebase into .context/.", source: "user" }),
      item("design-review", { description: "Check a UI change against the design rules.", source: "project" }),
      item("ux-audit", { description: "Walk every flow and rank what gets in the way.", source: "project" }),
      item("release-notes", { description: "Write the release notes from the merged commits.", source: "project", enabled: false }),
    ],
    plugins: [
      item("design-kit@example-plugins", { name: "design-kit", description: "Tokens, components and review checklists." }),
      item("lint-helpers@example-plugins", { name: "lint-helpers", description: "Run the linters and fix what is safe.", enabled: false }),
    ],
    mcp: [item("docs-search", { description: "Search the example project's docs." }), item("browser", { description: "Drive a headless browser.", source: "project", enabled: false })],
    agents: [item("explorer", { description: "Read-only search of the codebase." }), item("test-runner", { description: "Runs the tests and reads the output." })],
  };
}

/** The answers a preset's page needs: the folder's lists, and what a launch would go without (none). */
export const presetIpc = () => ({ claude_extensions: exampleExtensions() });

/* ------------------------------------------------------------------------------------------------- a read that hangs */

const held = new Set<(reason: Error) => void>();

/** A command that does not answer while its story is up, for a Loading story of a store: see `releaseHeld`. */
export const hangs = () => new Promise<never>((_, reject) => held.add(reject));

/**
 * Fails what `hangs` holds, when its story is left (`beforeEach: () => releaseHeld`). A store keeps the read under way
 * in a module's own Map, which no reset empties: unanswered, the next story of the same page would wait on it for good.
 */
export async function releaseHeld() {
  for (const reject of held) reject(new Error("The story was left."));
  held.clear();
  // The store's own catch and finally, before the next story is laid in.
  await new Promise((done) => setTimeout(done, 0));
}

/* -------------------------------------------------------------------------------------------------------- proposals */

export const PROPOSAL_UPDATE: PresetProposal = {
  id: "prop-update",
  projectId: PROJECT_ID,
  agentId: "t-wanda",
  agentName: "Wanda",
  kind: "update",
  presetId: "a3",
  presetName: "Design reviewer",
  change: {
    skills: ["design-review", "ux-audit", "release-notes"],
    plugins: [],
    model: "opus",
    effort: "high",
    permission: "work",
    instructions: "Review the change on screen first. Report what a person would see, with a screenshot of each finding.",
  },
  reason: "The reviews so far missed problems only a rendered page shows, and the release notes were written by hand each time.",
  sources: ["https://example.com/docs/design-reviews", "https://example.com/blog/review-checklists"],
  at: Date.parse("2026-12-18T09:00:00Z"),
};

export const PROPOSAL_CREATE: PresetProposal = {
  id: "prop-create",
  projectId: PROJECT_ID,
  agentId: "t-hulk",
  agentName: "Hulk",
  kind: "create",
  presetName: "Release helper",
  change: {
    name: "Release helper",
    skills: ["release-notes"],
    mcpServers: ["docs-search"],
    carriedMcpServers: [{ name: "browser", command: "npx", args: ["@example/browser-mcp@latest", "--headless"], env: { BROWSER_HOME: "{tmp}/browser" } }],
    instructions: "Write the release notes from the merged commits, then check the site shows them.",
  },
  reason: "Releases are cut by hand: an agent with the release notes skill and a browser can do the checks.",
  sources: [],
  at: Date.parse("2026-12-18T09:30:00Z"),
};

export function seedProposals(proposals: PresetProposal[] = [PROPOSAL_UPDATE, PROPOSAL_CREATE]) {
  presetProposalsStore.setState({ proposals });
}

/** A preset that names things this PC lacks: a skill, a plugin, a carried command. */
export const MISSING_PRESET = preset("m1", "Release helper", {
  description: "Writes the release notes and checks the site",
  skills: ["release-notes", "changelog-writer"],
  plugins: ["lint-helpers@example-plugins", "site-tools@example-plugins"],
  mcpServers: ["docs-search", "uptime"],
  carriedMcpServers: [{ name: "browser", command: "browser-mcp", args: ["--headless"], env: {} }],
});

export const MISSING_ITEMS = [
  { kind: "skill", name: "changelog-writer", reason: "notInstalled" },
  { kind: "plugin", name: "site-tools@example-plugins", reason: "notInstalled" },
  { kind: "mcpServer", name: "uptime", reason: "notApproved" },
  { kind: "mcpServer", name: "browser", reason: "commandNotFound", detail: "browser-mcp" },
] as const;

/* ----------------------------------------------------------------------------------------------------- fleet types */

export const exampleFleetTypes = (): FleetType[] => [
  {
    id: "ft-review",
    name: "Code review",
    description: "One reviewer per lens, then a summary of what they found.",
    playbook:
      "Ask first what to review: a commit range or a branch against its base.\n\nPhases:\n1. Review. Each reviewer writes one report, ranked, each finding with its file and line.\n2. Summary. The summariser merges the reports.\n\nGates: the plan is approved before anything starts.",
    roles: [
      { name: "Correctness reviewer", description: "Tries to break the change: edge cases, state and races.", presetId: "a3", level: "eleve", maxAtOnce: null, isolation: "shared" },
      { name: "Tests reviewer", description: "Checks the tests would fail if the change broke.", presetId: null, level: "moyen", maxAtOnce: 2, isolation: "shared" },
      { name: "Summariser", description: "Merges the reports into one order of work.", presetId: "a1", level: "eleve", maxAtOnce: 1, isolation: "shared" },
      { name: "Fixer", description: "Fixes one picked card, test first.", presetId: null, level: "moyen", maxAtOnce: null, isolation: "own" },
    ],
    phases: [
      { title: "Review", goal: "One report per lens, findings ranked with an input that shows each.", roles: ["Correctness reviewer", "Tests reviewer"], gate: "Do the scope and the lenses of this plan suit you?" },
      { title: "Summary", goal: "The reports merged and shown.", roles: ["Summariser"], gate: "" },
      { title: "Fix", goal: "Each picked card fixed and checked.", roles: ["Fixer"], gate: "Which cards are fixed now?" },
    ],
    switches: { budgets: "enforced", planApproval: "phase" },
    maxActive: 5,
    reportsFolder: "docs/reviews/{mission}",
    scratchFolder: "",
    templateId: "code-review",
  },
  {
    id: "ft-docs",
    name: "Docs drift",
    description: "Checks every doc page against the code, then fixes what drifted.",
    playbook: "",
    roles: [{ name: "Docs checker", description: "Reads each page against the code.", presetId: "a4", level: "faible", maxAtOnce: null, isolation: "shared" }],
    phases: [],
    switches: { budgets: "targets", planApproval: "whole" },
    maxActive: null,
    reportsFolder: "",
    scratchFolder: "",
    templateId: null,
  },
];

/** The project's fleet types, read. */
export function seedFleetTypes(types: FleetType[] = exampleFleetTypes(), projectId = PROJECT_ID) {
  fleetTypesStore.setState({ byProject: { [projectId]: { types } }, status: { [projectId]: "ready" } });
}

/* --------------------------------------------------------------------------------------------------------- plugins */

export function examplePlugins(): PluginsList {
  const can = { switchHere: true, switchEverywhere: true, update: true, remove: true };
  return {
    plugins: [
      {
        id: "design-kit@example-plugins",
        name: "design-kit",
        marketplace: "example-plugins",
        version: "2.4.0",
        description: "Tokens, components and review checklists for interfaces, with a reviewer that reads a screen as a person would.",
        group: "here",
        on: true,
        decidedBy: "everywhere",
        onEverywhere: true,
        installs: ["everywhere"],
        otherProjects: [],
        brings: [
          { kind: "skills", items: ["design-review", "ux-audit", "copy-check"].map((name) => ({ name, description: `The ${name} skill.` })) },
          { kind: "commands", items: [{ name: "audit" }, { name: "polish" }] },
          { kind: "agents", items: [{ name: "screen-reviewer" }] },
          { kind: "hooks", items: [{ name: "after-edit" }] },
        ],
        updatedAt: "2026-12-10T10:00:00Z",
        dataBytes: 2_400_000,
        hasOptions: true,
        can,
      },
      {
        id: "lint-helpers@example-plugins",
        name: "lint-helpers",
        marketplace: "example-plugins",
        version: "0.9.2",
        description: "Run the linters and fix what is safe.",
        group: "here",
        on: false,
        decidedBy: "here",
        onEverywhere: true,
        installs: ["everywhere", "here"],
        otherProjects: ["D:/Projects/dummyindex"],
        brings: [{ kind: "commands", items: [{ name: "lint" }, { name: "lint-fix" }] }],
        dataBytes: 0,
        hasOptions: false,
        can,
      },
      {
        id: "site-tools@team-plugins",
        name: "site-tools",
        marketplace: "team-plugins",
        description: "Build and preview the project's site.",
        group: "elsewhere",
        on: false,
        installs: [],
        otherProjects: ["D:/Projects/dummyindex", "D:/Projects/dummyPlane"],
        brings: [{ kind: "skills", items: [{ name: "site-preview" }] }],
        dataBytes: 0,
        hasOptions: false,
        can: { switchHere: false, switchEverywhere: false, update: false, remove: false },
      },
      {
        id: "session-helpers@built-in",
        name: "session-helpers",
        marketplace: "built-in",
        description: "Comes with the CLI.",
        group: "builtIn",
        on: true,
        installs: [],
        otherProjects: [],
        brings: [],
        dataBytes: 0,
        hasOptions: false,
        can: { switchHere: false, switchEverywhere: false, update: false, remove: false },
      },
    ],
    marketplaces: [
      { name: "example-plugins", source: "https://github.com/example/plugins", url: "https://github.com/example/plugins", own: true },
      { name: "team-plugins", source: "./marketplace", own: true },
      { name: "built-in", own: false },
    ],
  };
}

export const EXAMPLE_MARKETPLACES: Marketplace[] = examplePlugins().marketplaces;

export const AVAILABLE_PLUGINS: AvailablePlugin[] = [
  { id: "release-bot@example-plugins", name: "release-bot", marketplace: "example-plugins", version: "1.2.0", source: "https://github.com/example/release-bot", installs: 12_400, description: "Cuts releases: notes from the merged commits, a tag, the checks before and after." },
  { id: "test-runner@example-plugins", name: "test-runner", marketplace: "example-plugins", source: "https://github.com/example/test-runner", installs: 830, description: "Runs the tests the change touches and reads the output." },
  { id: "tiny-theme@team-plugins", name: "tiny-theme", marketplace: "team-plugins", source: "./plugins/tiny-theme", command: "npx @example/tiny-theme", description: "A theme for the terminal." },
  { id: "long-named-plugin@team-plugins", name: "a-plugin-with-a-rather-long-name-that-has-to-be-cut", marketplace: "team-plugins", source: "./plugins/long", installs: 1_200_000, description: "A very long description that wraps onto more than the two lines a result shows, so the rest of it is cut off at the end of the second line and nothing more is said here, nor in the page it opens, than what the marketplace gives." },
];

/**
 * The accounts read, none added. The Plugins section waits for them, and `loadAccounts` keeps its one read in a module
 * variable no reset empties: after the first story of a page it would never say `loaded` again.
 */
export const seedAccounts = () => accountsStore.setState({ profiles: [], active: null, loaded: true, unread: false });

/** The answers of the Plugins section: the installed list, the search, every run done. */
export function pluginsIpc(list: PluginsList = examplePlugins(), available: AvailablePlugin[] = AVAILABLE_PLUGINS): IpcAnswers {
  return {
    plugins_list: list,
    plugins_search: { plugins: available, total: 486 },
    plugins_run: { status: "done" },
  };
}

/* ---------------------------------------------------------------------------------------------------------- skills */

export const EXAMPLE_SKILLS: ProjectSkill[] = [
  { name: "release-notes", description: "Use when cutting a release: write the notes from the merged commits.", source: "dummyplane", extraFiles: 2 },
  { name: "review-a-change", description: "Use before you merge: read the diff as a reviewer would.", source: "dummyplane", extraFiles: 0 },
  { name: "index-the-repo", description: "Use when the .context folder is out of date.", source: "agents", extraFiles: 0 },
  { name: "design-review", description: "Use after a UI change: check it against the design rules.", source: "claude", extraFiles: 4 },
];

const SKILL_BODY = `## Steps

1. Read the commits since the last tag.
2. Group them: **features**, fixes, the rest.
3. Write one line each, in the user's words.

\`git log --oneline v1.0.0..HEAD\` lists them.

- Never name a commit hash in the notes.
- Link the pull request when there is one.`;

export function openedSkill(skill: ProjectSkill, patch: Partial<OpenedSkill> = {}): OpenedSkill {
  return {
    ...skill,
    body: SKILL_BODY,
    text: `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${SKILL_BODY}`,
    version: "v1",
    files: skill.extraFiles > 0 ? Array.from({ length: skill.extraFiles }, (_, i) => (i === 0 ? "scripts/collect.sh" : `references/guide-${i}.md`)) : [],
    path: `.dummyplane/skills/${skill.name}/SKILL.md`,
    ...patch,
  };
}

/** The answers of the Skills section: the list, and each skill read by its name. */
export function skillsIpc(skills: ProjectSkill[] = EXAMPLE_SKILLS, skipped = 0): IpcAnswers {
  return {
    skills_list: { skills, skipped },
    skills_read: ({ name, source }) => openedSkill(skills.find((s) => s.name === name && s.source === source) ?? skills[0]),
    skills_write: { status: "saved", version: "v2" },
    skills_delete: { status: "deleted" },
    skills_copy: { status: "copied", files: 1 },
  };
}

/* ---------------------------------------------------------------------------------------------- memory and notes */

const fact = (name: string, about: string, by: string, day: string, text: string): Fact => ({ name, about, by, at: `${day}T10:00:00Z`, text, version: "v1" });

export const EXAMPLE_FACTS: Fact[] = [
  fact("tests-need-the-seed", "tests", "Hulk", "2026-12-17", "The end-to-end tests need the seeded database: run `npm run seed` first, or the sign-in test fails on an empty table."),
  fact("dev-server-port", "tooling", "Thor", "2026-12-16", "The dev server listens on 5173; a second one started while it runs takes 5174 and the tests point at the wrong one."),
  fact("styles-live-in-tokens", "design", "Wanda", "2026-12-14", "Colours and radii come from `src/theme/tokens.css`. A hex value written in a component fails the theme test."),
  fact("migrations-are-numbered", "database", "Rogue", "2026-12-11", "Migrations are numbered and never edited once merged: add the next number instead."),
  fact("release-is-manual", "release", "Storm", "2026-12-05", "Releases are cut by hand with the release notes skill; a push to main does not publish."),
  fact("old-api-gone", "api", "Nehemia", "2026-08-02", "The old `/v1/session` endpoint is gone: use `/v2/session`."),
  fact("by-hand", "design", "", "2026-12-01", "Buttons are sentence case."),
  fact("long-fact", "tooling", "Loki", "2026-12-12", "Building the site needs the fonts copied first, which the postinstall script does; after a clean install with scripts skipped, run it by hand, or every page renders with the system font and the screenshot tests differ by a few pixels on every line, which looks like a layout bug and is not one."),
];

export const EXAMPLE_INSTRUCTIONS = `- Answer in short sentences.
- Commit messages follow **conventional commits**.
- Never push to \`main\`: open a pull request.
- Ask before adding a dependency.`;

export const EXAMPLE_GLOBAL_INSTRUCTIONS = "Keep temporary files in a scratch folder, never in the repo.";

export const EXAMPLE_NOTES: Note[] = [
  { name: "Roadmap", version: "v1", text: "# Roadmap\n\nThis quarter: [[Sign-in]] and [[Billing]].\n\n- [x] Sessions\n- [ ] Passkeys\n\n> Ship small, ship often.\n\nSee also [[Design rules]] and [[Not written yet]]." },
  { name: "Sign-in", version: "v1", text: "# Sign-in\n\nEmail and password first, then passkeys. Back to the [[Roadmap]].\n\n```ts\nconst session = await signIn(email, password);\n```\n\n1. The form: Hulk\n2. The tests: Thor" },
  { name: "Billing", version: "v1", text: "# Billing\n\nPlans and invoices. Uses [[Sign-in]] for the account." },
  { name: "Design rules", version: "v1", text: "# Design rules\n\nSentence case, one accent, no hex outside the tokens." },
];

/** The answers of the Memory tab: the instructions, the facts and the notes. */
export function memoryIpc({ facts = EXAMPLE_FACTS, instructions = EXAMPLE_INSTRUCTIONS, notes = EXAMPLE_NOTES, skipped = 0 } = {}): IpcAnswers {
  return {
    memory_instructions: instructions === "" ? null : { text: instructions, version: "v1" },
    memory_instructions_version: instructions === "" ? null : "v1",
    memory_learned: { facts, skipped },
    memory_write_instructions: { status: "saved", version: "v2" },
    memory_write_fact: { status: "saved", version: "v2" },
    memory_remove_fact: { status: "removed", text: "" },
    notes_all: { notes, skipped: 0 },
    notes_read: ({ name }) => ({ text: notes.find((n) => n.name === name)?.text ?? "", version: "v1" }),
    notes_version: "v1",
    notes_write: { status: "saved", version: "v2" },
    notes_remove: { status: "removed", text: "" },
  };
}

/* ----------------------------------------------------------------------------------------------------- suggestions */

const suggestion = (id: string, kind: Suggestion["kind"], title: string, why: string, draft: Suggestion["draft"], patch: Partial<Suggestion> = {}): Suggestion => ({
  id,
  kind,
  title,
  why,
  evidence: [],
  draft,
  source: "app",
  fingerprint: id,
  status: "new",
  at: Date.parse("2026-12-18T09:00:00Z"),
  ...patch,
});

export function exampleSuggestions(): Suggestion[] {
  return [
    suggestion(
      "s-preset",
      "preset",
      "Make a preset of the reviewing setup",
      "You gave the same two skills and one server to three sub-agents this week.",
      { kind: "preset", name: "Reviewer", agent: "claude", skills: ["code-review", "design-review"], plugins: [], mcpServers: ["docs-search"], instructions: "Review only: never edit the code under review." },
      { evidence: ["Three sub-agents started with code-review and docs-search.", "Two of them also had design-review."], at: Date.parse("2026-12-18T11:00:00Z") },
    ),
    suggestion(
      "s-fleet",
      "fleetType",
      "Keep this team as a fleet type",
      "The same three roles ran twice on the example project.",
      {
        kind: "fleetType",
        name: "Sign-in sweep",
        description: "Builder, tester, reviewer.",
        playbook: "",
        roles: [
          { name: "Builder", description: "", level: "moyen", maxAtOnce: null, skills: [], plugins: [], mcpServers: [] },
          { name: "Tester", description: "", level: "faible", maxAtOnce: 2, skills: [], plugins: [], mcpServers: [] },
          { name: "Reviewer", description: "", level: "eleve", maxAtOnce: 1, skills: [], plugins: [], mcpServers: [] },
        ],
        phases: [
          { title: "Build", goal: "", roles: ["Builder"] },
          { title: "Check", goal: "", roles: ["Tester", "Reviewer"] },
        ],
      },
      { source: "agent", by: "Hulk", at: Date.parse("2026-12-18T10:00:00Z") },
    ),
    suggestion(
      "s-skill",
      "skill",
      "Write a skill for cutting a release",
      "The same seven steps came back in three sessions.",
      {
        kind: "skill",
        name: "cut-a-release",
        description: "Use when cutting a release of the example project.",
        body: "## Steps\n\n1. Run the tests.\n2. Write the notes from the merged commits.\n3. Bump the version.\n4. Tag it.\n5. Wait for the build.\n6. Check the download works.\n7. Post the notes.\n8. Close the milestone.",
      },
      { source: "memory" },
    ),
    suggestion("s-plugin", "plugin", "Add the release helper plugin", "Releases take several manual steps that this plugin covers.", { kind: "plugin", plugin: "release-bot@example-plugins" }, { source: "agent", by: "Thor", at: Date.parse("2026-12-17T10:00:00Z") }),
    suggestion(
      "s-memory",
      "memory",
      "Tidy what agents learned",
      "Two facts say the same thing and one is out of date.",
      {
        kind: "memory",
        items: [
          { item: { op: "add", text: "Run the database seed before the end-to-end tests.", about: "tests" }, fingerprint: "m1", status: "new" },
          { item: { op: "merge", facts: [{ name: "dev-server-port", version: "v1" }, { name: "long-fact", version: "v1" }], text: "The dev server uses 5173 and the site build needs the fonts copied first.", about: "tooling" }, fingerprint: "m2", status: "new" },
          { item: { op: "forget", fact: { name: "old-api-gone", version: "v1" }, why: "The endpoint it warns of no longer exists." }, fingerprint: "m3", status: "new" },
          { item: { op: "instructions", text: "Ask before adding a dependency." }, fingerprint: "m4", status: "new" },
        ],
      },
      { at: Date.parse("2026-12-16T10:00:00Z") },
    ),
  ];
}

export function seedSuggestions(items: Suggestion[] = exampleSuggestions(), projectId = PROJECT_ID) {
  suggestionsStore.setState({ byProject: { [projectId]: { items, decided: [], kits: {}, teams: {} } }, status: { [projectId]: "ready" } });
}

/* ------------------------------------------------------------------------------------------------- the whole page */

/** What a story of the whole Settings page starts from: the example project with something in every section. */
export function settingsWorld(): Fixtures {
  return {
    projects: exampleProjects(),
    presets: examplePresets(),
    ipc: { ...presetIpc(), ...pluginsIpc(), ...skillsIpc(), ...memoryIpc(), "plugin:app|version": "0.9.0" },
    apply: () => {
      // A half-typed skill and an open note live in modules' own Maps: none is carried over from another story.
      dropUnsavedSkill(PROJECT_ID);
      forgetNotesSessions();
      seedAccounts();
      seedFleetTypes();
    },
  };
}
