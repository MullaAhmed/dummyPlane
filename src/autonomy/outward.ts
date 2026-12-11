/**
 * What a Decider never approves (`@/agents/parentControl` `parentMayPick`): a permission request whose command reaches
 * outside the user's machine or cannot be taken back. Pushing code, publishing a package or a release, deploying,
 * sending a message, mail or a payment: the user does that, not a model answering for them. It is the backstop of the
 * Decider's brief, which says the same in words: a match here makes Yes refused whatever the Decider thinks of it.
 * Imports nothing: the dialog policy reads it.
 */

/** Each family of outward-facing command, matched anywhere in a dialog's text, with a word or two that names it. */
const OUTWARD: readonly [RegExp, string][] = [
  // `git push`, `git -C x push`, `git push --force`: git, then push before the command ends (`&&`, `;`, `|`).
  [/\bgit\b[^;&|\n]*?\bpush\b/i, "git push"],
  [/\bgh\s+release\b/i, "gh release"],
  [/\bgh\s+pr\s+(create|merge|comment|review|close|reopen|edit|ready)\b/i, "gh pr"],
  [/\bgh\s+issue\s+(create|comment|close|reopen|edit|delete|transfer)\b/i, "gh issue"],
  [/\bgh\s+repo\s+(create|delete|edit|rename|archive|fork|sync)\b/i, "gh repo"],
  [/\bgh\s+(workflow\s+(run|enable|disable)|run\s+(rerun|cancel)|gist\s+(create|edit|delete)|secret|variable|label\s+(create|edit|delete))\b/i, "gh"],
  // `gh api` that writes: a method other than GET, or fields (which make it a POST).
  [/\bgh\s+api\b[^;&|\n]*(-X\s*|--method[\s=]+)(POST|PUT|PATCH|DELETE)\b/i, "gh api"],
  [/\bgh\s+api\b[^;&|\n]*\s(-f|-F|--field|--raw-field|--input)\b/i, "gh api"],
  [/\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|deprecate|dist-tag|owner)\b/i, "publish a package"],
  [/\b(cargo|poetry|twine|gem|flit|hatch)\s+(publish|upload|push|yank)\b/i, "publish a package"],
  [/\b(dotnet\s+nuget|nuget)\s+push\b/i, "publish a package"],
  [/\b(docker|podman|helm)\s+push\b/i, "push an image"],
  // Deploys: a hosting CLI, infrastructure applied or destroyed, a cluster changed.
  [/\b(vercel|netlify|firebase|flyctl|fly|wrangler|heroku|surge|sls|serverless|cdk|eb|amplify|doctl)\s+([^;&|\n]*\s)?(deploy|publish|release|--prod)\b/i, "deploy"],
  // A bare `vercel` deploys a preview: any of its commands but those that only read or run it here.
  [/\bvercel(\s+(?!dev\b|build\b|env\b|login\b|logout\b|link\b|whoami\b|ls\b|list\b|logs\b|inspect\b|pull\b|help\b|--version\b)|\s*$)/i, "deploy"],
  [/\b(gcloud|az|aws)\b[^;&|\n]*\bdeploy\b/i, "deploy"],
  [/\brailway\s+up\b/i, "deploy"],
  [/\b(terraform|tofu|pulumi)\s+(apply|destroy|up|import)\b/i, "change infrastructure"],
  [/\bkubectl\s+(apply|create|delete|replace|patch|rollout|scale|set|edit)\b/i, "change a cluster"],
  [/\bgh-pages\b/i, "deploy"],
  // Mail and messages from the shell.
  [/\b(sendmail|mailx|mutt|Send-MailMessage)\b/i, "send mail"],
  // A request that sends something to a host other than this machine.
  [/\b(curl|wget|http|https|xh|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b[^;&|\n]*(-X\s*(POST|PUT|PATCH|DELETE)|--request[\s=]+(POST|PUT|PATCH|DELETE)|\s-d\b|--data|\s-F\b|--form|\s-T\b|--upload-file|--post-|-Method\s+(Post|Put|Patch|Delete))/i, "send a request"],
  // An MCP tool that sends, publishes, merges or pays, as Claude Code names it ("slack - send_message (MCP)", "mcp__gmail__send").
  [/(mcp__|\(MCP\))[^\n]*?(?<![a-z])(send|post|publish|deploy|merge|push|reply|comment|tweet|email|mail|invite|share|pay|charge|transfer|refund|create_?(issue|pull|pr|release|comment))/i, "an MCP tool that sends or publishes"],
  [/(?<![a-z])(send|post|publish|deploy|merge|push|reply|comment|tweet|email|mail|invite|share|pay|charge|transfer|refund|create_?(issue|pull|pr|release|comment))[_a-z]*[^\n]*?(\(MCP\)|mcp__)/i, "an MCP tool that sends or publishes"],
];

/** A request to a host is local when every address it names is this machine's. */
const LOCAL_ONLY = /^(?:(?!https?:\/\/(?!(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)\b)).)*$/is;
const NAMES_A_HOST = /https?:\/\//i;

/** The border a permission request draws around its command, and the room it leaves. */
const BORDER = /^\s*[│┃|]\s?/;

/**
 * A dialog's lines as one text, two ways: joined with spaces, as words wrapped at a space read; and joined with
 * nothing, as a word wrapped in its middle reads ("git pu" over "sh origin"). Either may show the command.
 */
function readings(texts: readonly (string | undefined)[]): string[] {
  const lines = texts.filter((text): text is string => Boolean(text)).map((line) => line.replace(BORDER, "").trimEnd());
  return [lines.map((line) => line.trim()).join(" "), lines.map((line) => line.trim()).join("")];
}

/**
 * The outward-facing thing a dialog asks to run, named in a few words ("git push", "deploy"), or null when none
 * shows. Its text is the agent's terminal's: untrusted, and only ever read here.
 */
export function outwardCommand(texts: readonly (string | undefined)[]): string | null {
  for (const text of readings(texts)) {
    for (const [pattern, name] of OUTWARD) {
      if (!pattern.test(text)) continue;
      // A request to this machine only (a dev server's API) sends nothing out.
      if (name === "send a request" && NAMES_A_HOST.test(text) && LOCAL_ONLY.test(text)) continue;
      return name;
    }
  }
  return null;
}

/**
 * Whether a line of a dialog was cut where the screen ran out (`@/agents/dialogScreen`'s cut ends it with "…"): the
 * command is then not all there to read, and a Decider says No rather than approve what it could not see.
 */
export const cutShort = (lines: readonly string[]): boolean => lines.some((line) => line.trimEnd().endsWith("…"));
