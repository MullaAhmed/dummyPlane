import type { SetupText, SetupWaiting, SetupWaits } from "@/library/types";

const one = (id: string, over: Partial<SetupWaits>): SetupWaits => ({ id, what: "skill", name: id, runs: false, programs: ["claude"], path: `.claude/skills/${id}`, shown: null, fingerprint: `of ${id}`, held: null, change: "new", declined: false, files: [], ...over });

export const HOOK = one("lint-hook", { what: "hook", name: "PostToolUse", runs: true, path: ".claude/settings.json", shown: "node scripts/lint.mjs --fix --changed \"$CLAUDE_FILE_PATHS\"", change: "changed", files: [{ path: "scripts/lint.mjs", change: "changed" }] });
export const SERVER = one("docs", { what: "server", name: "docs", runs: true, path: ".mcp.json", shown: "npx -y @example/docs-mcp@2.4.0 --root ./docs --port 4100" });
export const MODE = one("mode", { what: "mode", name: "acceptEdits", runs: true, path: ".claude/settings.json" });
export const REVIEW = one("review-a-change", { change: "changed", files: [{ path: ".claude/skills/review-a-change/SKILL.md", change: "changed" }] });
export const NOTES = one("release-notes", { what: "command", path: ".claude/commands/release-notes.md" });
export const BIG = one("recorder", { runs: false, held: { why: "tooBig", subject: ".claude/skills/recorder/model.bin" }, fingerprint: null });
export const LEFT = one("old-rules", { what: "outputStyle", name: "terse", path: ".claude/output-styles/terse.md", declined: true });
export const ODD = one("odd", { what: "hook", name: "SessionStart", runs: true, path: ".claude/settings.json", shown: "node scripts/start\u202e-tools.mjs" });

export const waitingOf = (waits: SetupWaits[], over: Partial<SetupWaiting> = {}): SetupWaiting => ({ waits, ask: waits.some((w) => !w.declined && w.fingerprint !== null), fault: false, subfolders: true, ...over });

export const TEXTS: SetupText[] = [
  {
    path: ".claude/skills/review-a-change/SKILL.md",
    before: "# Review a change\n\n1. Read the diff\n2. Run the tests\n3. Write what you found\n4. Keep it short\n",
    now: "# Review a change\n\n1. Read the diff\n2. Run the tests, twice if one fails\n3. Write what you found\n4. Keep it short\n5. Post it on the pull request\n",
  },
  { path: ".claude/skills/review-a-change/token.txt", before: null, now: null },
];

export const setupIpc = (waiting: SetupWaiting) => ({
  library_waiting: waiting,
  library_texts: ({ id }: { id?: unknown }) => (id === REVIEW.id ? TEXTS : []),
  library_origin: { commit: { hash: "4f1c2d8", subject: "Lint each changed file", author: "Robin" }, uncommitted: 1 },
  library_approve: { status: "done", saved: true, now: waitingOf([]) },
  library_start_without: { status: "done", saved: true, now: waitingOf([]) },
});

/**
 * A project that comes with much at once, as one met in the app: two start hooks, five servers (one with a key kept
 * out of sight), an add-on with code, a mode and a permission, then the texts. Some of it is not committed.
 */
export const MANY: SetupWaits[] = [
  one("start-env", { what: "hook", name: "SessionStart", runs: true, path: ".claude/settings.json", shown: "bash -c 'source .env.local && node scripts/session-start.mjs --print-context --project example-project'" }),
  one("start-deps", { what: "hook", name: "SessionStart", runs: true, path: ".claude/settings.json", shown: "pnpm install --frozen-lockfile --silent" }),
  one("lab", { what: "code", name: "lab", runs: true, path: ".claude/skills/lab", files: [{ path: ".claude/skills/lab/.claude-plugin/plugin.json", change: "new" }, { path: ".claude/skills/lab/hooks/hooks.json", change: "new" }, { path: ".claude/skills/lab/register.ts", change: "new" }] }),
  one("design-kit", { what: "plugin", name: "design-kit", runs: true, path: ".claude/plugins/design-kit", files: [{ path: ".claude/plugins/design-kit/.claude-plugin/plugin.json", change: "new" }] }),
  one("figma", { what: "server", name: "figma", runs: true, path: ".mcp.json", shown: 'https://mcp.figma.com/mcp\ntype: "http"' }),
  one("firecrawl", { what: "server", name: "firecrawl", runs: true, path: ".mcp.json", shown: "op run -- npx -y firecrawl-mcp\nFIRECRAWL_API_KEY=(hidden)" }),
  one("linear", { what: "server", name: "linear", runs: true, path: ".mcp.json", shown: "npx -y mcp-remote https://mcp.linear.app/sse" }),
  one("github", { what: "server", name: "github", runs: true, path: ".mcp.json", shown: 'https://api.githubcopilot.com/mcp/\nAuthorization=(hidden)\ntype: "http"' }),
  SERVER,
  one("mode", { what: "mode", name: "acceptEdits", runs: true, path: ".claude/settings.json", shown: "acceptEdits" }),
  one("allow-bash", { what: "permission", name: "Bash(pnpm run *)", runs: true, path: ".claude/settings.json", shown: "Bash(pnpm run *)" }),
  one("codex-rules", { what: "rule", name: "default.rules", runs: true, path: ".codex/rules/default.rules" }),
  one("ship", { runs: true, path: ".claude/skills/ship", shown: "Bash(git push *)" }),
  one("review-a-change", { change: "new", path: ".claude/skills/review-a-change" }),
  one("deploy", { path: ".claude/skills/deploy", unshown: 1, files: [{ path: ".claude/skills/deploy/SKILL.md", change: "new" }, { path: ".claude/skills/deploy/token.txt", change: "new" }] }),
  NOTES,
];
