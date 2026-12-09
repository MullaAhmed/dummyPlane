/**
 * What Claude Code's screen said when the plan's usage ran out, as the sessions of dummyPlane's own agents recorded it
 * (the transcripts under ~/.claude/projects, 11 Nov to 4 Dec 2026). Each hit has the message's own timestamp and the
 * reset Claude Code gave beside it (`quotaLimits.resetsAt`, epoch seconds): the ground truth the reset time on the
 * screen is read against.
 */
export const LIMIT_HITS = [
  { text: "You've hit your 5-hour limit · resets 12:20am (Asia/Kolkata)", at: "2026-11-11T17:46:24.022Z", resetsAt: 1794423000 },
  { text: "You've hit your 5-hour limit · resets 12:10pm (Asia/Kolkata)", at: "2026-11-12T04:27:51.759Z", resetsAt: 1794465600 },
  { text: "You've hit your 5-hour limit · resets 3pm (Asia/Kolkata)", at: "2026-11-16T08:40:51.043Z", resetsAt: 1794821400 },
  { text: "You've hit your 5-hour limit · resets 1:40am (Asia/Kolkata)", at: "2026-11-16T17:26:38.185Z", resetsAt: 1794859800 },
  { text: "You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)", at: "2026-11-19T02:14:05.361Z", resetsAt: 1795063800 },
  // A weekly limit 7 h away: a time of day alone, as the 5-hour one.
  { text: "You've hit your weekly limit · resets 2:30am (Asia/Kolkata) · out of usage credits", at: "2026-11-25T13:55:07.454Z", resetsAt: 1795640400 },
  { text: "You've hit your 5-hour limit · resets 12:10am (Asia/Kolkata)", at: "2026-11-26T16:40:04.319Z", resetsAt: 1795718400 },
  { text: "You've hit your 5-hour limit · resets 12:10am (Asia/Kolkata)", at: "2026-12-04T15:47:34.566Z", resetsAt: 1796409600 },
];

/** The monthly spend limit, 22 Oct: no reset on it at all. */
export const SPEND_LIMIT = "You've hit your monthly spend limit. Switch to another model to continue.";

/**
 * The bottom of a terminal that hit the limit (19 Nov, three agents of web-foundation: the same rows in each), as the
 * session's own transcript recorded the agent's screen: its last tool's summary, Claude Code's error row (indented two
 * columns), the `/usage-credits` hint, Claude's own lines at column 0 (the wait, then the wait ended: the login
 * changed), the prompt box with the agent's name in its rule, a "⚠" footer, the mode line. Rows are as `freshText` gives
 * them: right-trimmed.
 */
export const LIMIT_SCREEN = [
  "  Searched for 2 patterns, listed 1 directory, ran 2 shell commands",
  "",
  "● Advising using Fable 5.2",
  "  ⎿  ✔ Advisor has reviewed the conversation and will apply the feedback",
  "",
  "  Ran 2 shell commands",
  "  ⎿  You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)",
  "     /usage-credits to finish what you’re working on.",
  "",
  "● Usage limit reached · continuing automatically at 10:20am · esc to cancel",
  "",
  "● Automatic continue stopped · your login changed or ended · send a prompt to",
  "  continue",
  "",
  "──────────────────────────────────────────────────────────── Engine executors + SSRF guard ─",
  "❯",
  "────────────────────────────────────────────────────────────────────────────────────────────",
  "  ⚠ Usage limit reached · limit resets 10:20am · clau.de/wrap-up",
  "",
  "  ⏵⏵ auto mode on (shift+tab to cycle) · ← 1 agent",
].join("\n");

/** The same, 80 columns wide: Claude's wait line wraps, and the rows are padded to the width. */
export const LIMIT_SCREEN_NARROW = [
  "  ⎿  You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)               ",
  "     /usage-credits to finish what you’re working on.                           ",
  "                                                                                ",
  "● Usage limit reached · continuing automatically at 10:20am · esc to            ",
  "  cancel                                                                        ",
  "                                                                                ",
  "● Automatic continue stopped · your login changed or ended · send a             ",
  "  prompt to continue                                                            ",
  "                                                                                ",
  "──────────────────────────────────────────────────────── MCP OAuth integration ─",
  "❯   ",
  "────────────────────────────────────────────────────────────────────────────────",
  "",
  "  ⏵⏵ auto mode on (shift+tab to cycle) · ← 1 agent",
].join("\n");
