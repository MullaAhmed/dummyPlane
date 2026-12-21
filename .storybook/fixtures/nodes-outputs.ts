/*
 * OpenUI Lang programs the output stories draw (src/openui, src/nodes/output): example work only. Each ends with the
 * kit mark, as the app stores a program it accepted: without it, a program may be read as an old one and translated.
 */

/** The line that ends a stored program of the kit (src/openui/kit/check.ts `KIT_MARK`). */
export const MARK = "\n// openui: kit";

/** A verdict, figures, a table with Tags, a chart, steps, folded detail and a follow-up button. */
export const REPORT_UI = `root = Stack([verdict, figures, tabs, next])
verdict = Callout("error", "Not ready to merge", "Three tests fail in the sign-in page: a redirect drops its query.")
figures = Stack([MetricIndicatorInline(409, "passed"), MetricIndicatorInline(3, "failed"), MetricIndicatorInline(4, "skipped"), MetricIndicatorInline("48 s", "duration")], "row", "l", null, null, true)
tabs = Tabs([TabItem("failing", "Failing · 3", [failing]), TabItem("slow", "Slowest", [slow]), TabItem("plan", "Plan", [plan])])
failing = Table([Col("Test", ["keeps the query", "signs out", "locks after five tries"]), Col("Status", [Tag("Failed", "danger"), Tag("Failed", "danger"), Tag("Failed", "danger")]), Col("Time, ms", [412, 88, 61], "number")])
slow = HorizontalBarChart(["sign-in", "sessions", "redirect", "cookies"], [Series("Time, ms", [4210, 2890, 1900, 1240])])
plan = Steps([StepsItem("Rewrite the redirect", "src/auth/redirect.ts", "done"), StepsItem("Move the tests", "vitest, 412 passing", "active"), StepsItem("Delete the old helper", "after the tests move", "todo")])
next = Button("Fix the three tests", @ToAssistant("Fix the three failing tests"), "secondary")${MARK}`;

export const verdictUi = (variant: "success" | "warning" | "danger" | "info" | "neutral", title: string) => `root = Stack([verdict, facts])
verdict = Callout("${variant}", "${title}", "The sign-in flow, checked end to end on the example project.")
facts = EntityList([{left: "Branch", right: "dummyplane/sign-in"}, {left: "Files", right: "6"}, {left: "Tests", right: "412"}])${MARK}`;

export const MARKDOWN_UI = `## Sign-in rework

The redirect now keeps **the page you came from**, query included.

1. \`POST /auth/sign-in\` sets the cookie.
2. The page reads \`?from=\`.

| File | Change |
| --- | --- |
| redirect.ts | keeps the query |
| session.ts | 30 day cookie |
`;

/** A statement the parser cannot read: what parsed shows, then "Show source". */
export const BROKEN_UI = `root = Stack([verdict, gone, bad])
verdict = Callout("warning", "Partly shown", "One part of this program cannot be read.")
bad = Table([Col("Test", ["a"]${MARK}`;
