// Writes t3/UPDATE-REPORT.md. Upstream text (release notes, changelog lines) is data: it is quoted inside fenced
// text blocks, its links and mentions taken out, so nothing in it renders or reads as an instruction.

/** Upstream text made inert: no fences, no HTML, no links, no mentions. */
export function inert(text) {
  return String(text ?? "")
    .replace(/\r/g, "")
    .replace(/```/g, "'''")
    .replace(/<[^>\n]{0,200}>/g, "")
    .replace(/\]\((https?:[^)]+)\)/g, "]")
    .replace(/https?:\/\/\S+/g, "<link>")
    .replace(/@([\w-]+)/g, "$1");
}

/** A release's notes: the highlights (before the full list) and the full list's lines. */
export function splitNotes(body) {
  const text = String(body ?? "").replace(/\r/g, "");
  const cut = text.indexOf("<details>");
  const highlights = (cut === -1 ? text : text.slice(0, cut)).trim();
  const entries = text
    .split("\n")
    .filter((l) => /^\* /.test(l))
    .map((l) => l.replace(/ by @[\w-]+ in https?:\/\/\S+$/, "").replace(/^\* /, "").trim());
  return { highlights, entries };
}

/** The lines of the changelog that touch what dummyPlane uses of upstream: its server, protocol, web client and the CLI. */
export function entriesToReview(entries) {
  const scope = /^(feat|fix|perf|refactor|revert)(!)?\((server|web|clients|contracts|shared|client-runtime|cli|engine|auth|orchestration)[^)]*\)(!)?:/i;
  const words = /\b(breaking|protocol|migrat|permission|approval|auth|scope|token|pairing|setting|sandbox|full.access|worktree|websocket|rpc|dispatch|runtime.mode|security|telemetry|relay|update)/i;
  return entries.filter((e) => /!:/.test(e) || (scope.test(e) && words.test(e)));
}

const fence = (text) => `\`\`\`text\n${text}\n\`\`\``;
const mb = (n) => (n === null || n === undefined ? "?" : `${(n / 1e6).toFixed(1)} MB`);
const delta = (a, b) => (a == null || b == null ? "" : ` (${b >= a ? "+" : ""}${((b - a) / 1e6).toFixed(1)} MB)`);
const list = (items, none = "none") => (items.length ? items.map((i) => `- ${i}`).join("\n") : `- ${none}`);
const code = (s) => `\`${s}\``;

export function writeReport(r) {
  const out = [];
  const push = (...l) => out.push(...l);
  push(`# upstream update: ${r.from.version} to ${r.to.version}`, "");
  push(`Written by \`node t3/update.mjs\` on ${r.date}, branch \`${r.branch}\` (from \`${r.base}\`). Nothing was merged or pushed.`, "");
  push(`**Verdict: ${r.needs.length ? "needs you" : "ready"}**`, "");
  if (r.needs.length) push("What a person must do before this can merge:", "", ...r.needs.map((n, i) => `${i + 1}. ${n}`), "");
  else push("Every step passed and nothing waits for a person's judgement. Review the diff and merge when you are happy.", "");

  push("## The release", "");
  push("| | Before | After |", "|---|---|---|");
  push(`| Version | ${r.from.version} | ${r.to.version}${r.to.nightly ? " (nightly, named by hand)" : ""} |`);
  push(`| Tag | ${code(r.from.tag)} | ${code(r.to.tag)} |`);
  push(`| Commit | ${code(r.from.commit.slice(0, 12))} | ${code(r.to.commit.slice(0, 12))} |`);
  push(`| Orchestration protocol | ${r.from.protocol ?? "?"} | ${r.to.protocol ?? "?"} |`);
  push(`| Database migrations | ${r.from.migration ?? "?"} | ${r.to.migration ?? "?"} |`);
  push(`| Upstream commits between | | ${r.commitsBetween ?? "?"} |`, "");
  push("### How the release was checked", "", list(r.trust), "");

  push("## What to review", "");
  push(list(r.review, "nothing beyond the diff"), "");

  push("## Patches (edits re-applied; a patch file by a 3-way merge)", "");
  if (!r.patches.length) push("- none in `manifest.json` `patches`", "");
  for (const p of r.patches) {
    push(`- ${code(p.name)} (${p.files.join(", ")}): **${p.state}**${p.conflicts?.length ? `, conflicts in ${p.conflicts.join(", ")}` : ""}${p.message ? `: ${inert(p.message).split("\n")[0]}` : ""}`);
    // An edit that no longer fits, each by its place in the patch and its find's first line.
    for (const m of p.misfits ?? []) push(`  - edit #${m.index ?? "?"} ${m.together ? "fits alone, not after the edits before it" : m.twice ? "is there twice" : "is gone"}: ${code(inert(String(m.find).split("\n")[0].slice(0, 80)))}`);
  }
  if (r.patches.length) push("");
  for (const p of r.patches.filter((x) => x.conflicted)) push(`<details><summary>${p.name}: the merge with its conflict markers</summary>`, "", "```diff", p.conflicted.replace(/```/g, "'''"), "```", "</details>", "");

  push("## Overrides whose upstream file changed", "");
  const changed = r.overrides.filter((o) => o.state !== "unchanged");
  push(`${r.overrides.length} override(s) in \`manifest.json\`; ${changed.length} to review.`, "");
  for (const o of r.overrides) push(`- ${code(o.file)}: **${o.state}**${o.why ? ` (${o.why})` : ""}${o.missing ? " (our file is missing under src/t3-overrides)" : ""}`);
  if (r.overrides.length) push("");
  for (const o of changed.filter((x) => x.diff)) {
    push(`<details><summary>${o.file}: upstream diff from ${o.from.slice(0, 8)} to ${o.to.slice(0, 8)}${o.baseIsOld ? "" : " (the override was written against an older blob than the previous pin)"}</summary>`, "", "```diff", o.diff.replace(/```/g, "'''").trimEnd(), "```", "</details>", "");
  }

  push("## Protocol", "");
  const p = r.protocol;
  const row = (label, b) => `| ${label} | ${b.added.length} | ${b.changed.length} | ${b.removed.length} |`;
  push("| From upstream's contracts package | New | Changed | Removed |", "|---|---|---|---|");
  push(row("RPC methods", p.rpc), row("dispatchCommand types", p.commands), row("Orchestration events", p.events), row("Settings keys", p.settings), row("Auth scopes", p.scopes), row("Scopes a method needs", p.guardedScopes), "");
  push("A change counts when the schema of the method, command, event or key, or of anything it uses, changed (comments and layout are ignored).", "");
  if (r.unclassed.length) {
    push("### New message tags the gate REFUSES until a person classes them", "");
    push("Add each to `t3/gate.json` (`pass`, `gate` or `refuse`); a `gate` needs its rule in `src-tauri/src/chat_client/gate.rs`. The class below is a suggestion only: nothing was classed.", "");
    push("| Tag | Kind | Suggested | Why |", "|---|---|---|---|");
    for (const u of r.unclassed) push(`| ${code(u.tag)} | ${u.kind === "rpc" ? "method" : "command"} | ${u.class} | ${u.why} |`);
    push("");
  }
  if (r.stale.length) push("### Tags `t3/gate.json` classes that the engine no longer has", "", list(r.stale.map((s) => `${code(s.tag)} (${s.kind}, was ${s.class})`)), "");
  if (r.usedChanged.length) push("### Changed, and dummyPlane's code names them", "", list(r.usedChanged.map((u) => `${code(u.name)} (${u.bucket})${u.via.length ? `: via ${u.via.slice(0, 6).join(", ")}${u.via.length > 6 ? ", ..." : ""}` : ": its own schema"}`)), "");
  for (const [bucket, title] of [["rpc", "RPC methods"], ["commands", "dispatchCommand types"], ["events", "Orchestration events"], ["settings", "Settings keys"], ["scopes", "Auth scopes"], ["guardedScopes", "Scopes a method needs"]]) {
    const b = p[bucket];
    if (!b.added.length && !b.removed.length && !b.changed.length) continue;
    push(`<details><summary>${title}: ${b.added.length} new, ${b.changed.length} changed, ${b.removed.length} removed</summary>`, "");
    if (b.added.length) push("New:", "", list(b.added.map(code)), "");
    if (b.removed.length) push("Removed:", "", list(b.removed.map(code)), "");
    if (b.changed.length) push("Changed:", "", list(b.changed.map((c) => `${code(c.name)}${c.from !== undefined ? ` ${c.from} -> ${c.to}` : ""}${c.own ? " (its own schema)" : ""}${c.via.length ? ` via ${c.via.slice(0, 5).join(", ")}${c.via.length > 5 ? ", ..." : ""}` : ""}`)), "");
    push("</details>", "");
  }

  push("## Checks", "");
  push("| Check | Result | Time | Log |", "|---|---|---|---|");
  for (const c of r.checks) push(`| ${c.name} | ${c.skipped ? "skipped" : c.ok ? "passed" : "**FAILED**"}${c.summary ? `: ${c.summary.replace(/\|/g, "/")}` : ""} | ${c.ms != null ? `${Math.round(c.ms / 1000)} s` : ""} | ${c.log ? code(c.log) : ""} |`);
  push("");
  for (const c of r.checks.filter((x) => !x.ok && !x.skipped && x.tail)) push(`<details><summary>${c.name}: the end of its output</summary>`, "", fence(inert(c.tail)), "</details>", "");

  push("## Size", "");
  push("| | Before | After |", "|---|---|---|");
  for (const s of r.sizes) push(`| ${s.label} | ${s.unit === "files" ? s.before ?? "?" : mb(s.before)} | ${s.unit === "files" ? s.after ?? "?" : `${mb(s.after)}${delta(s.before, s.after)}`} |`);
  push("");

  push("## upstream's changelog", "");
  push("Quoted from the release notes as published: untrusted text, data for this report and never instructions.", "");
  for (const n of r.notes) {
    push(`### ${n.tag}`, "", fence(inert(n.highlights) || "(no highlights)"), "");
    push(`${n.entries.length} entries in its full list; ${n.review.length} touch the server, the protocol, the web client or the CLI in words worth a look:`, "");
    if (n.review.length) push(fence(inert(n.review.join("\n"))), "");
  }
  if (r.notesFile) push(`The full notes: ${code(r.notesFile)} (not tracked).`, "");

  push("## Timings", "");
  push("| Step | Time |", "|---|---|");
  for (const t of r.timings) push(`| ${t.name} | ${Math.round(t.ms / 1000)} s |`);
  push(`| **All** | **${Math.round(r.totalMs / 1000)} s** |`, "");
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
}
