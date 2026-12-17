---
name: dummyplane-output
description: How to design an output that dummyPlane draws beside your terminal with show_output (OpenUI Lang) so the user gets it at a glance on a zoomable canvas. The verdict comes first, then the figures, with the detail behind a click. Read it before your first show_output; output_guide returns it after the syntax.
---

# Designing a dummyPlane output

An output is looked at, not read: it sits on a canvas the user pans and zooms, beside a dozen terminals. Its header already shows the title and who sent it. In five seconds it has to say what happened and whether the user must act.

You choose the components and the words; dummyPlane draws them in the app's own type and palette, so you never pick a colour, a size or a font. It draws three tiers: the first `Callout` as the headline and the figures as large tiles, both legible on a zoomed-out canvas; then labels, Tags and each table row's name; then the rest. Put what matters in the first tier. The node follows its content; set `width` only for a wide table.

## Pick the component by the job

| The content | Use | Not |
|---|---|---|
| The verdict, what needs the user | `Callout`, its title a few words, or `TextCallout` for one line | Bold text, several verdicts |
| One to four headline figures | `MetricIndicatorInline` in a row `Stack`; `MetricIndicatorWithStrikethrough` when the previous value matters | A chart of one or two bars |
| Items that each have a status | `Table`, the status column of `Tag` | A list of sentences, a Card per item |
| A plan, steps, a checklist | `Steps` with a status on each `StepsItem` | A bulleted list with ticks typed in |
| Facts about one thing | `EntityList` | A two-column table |
| Parts of a whole, six at most | `SingleStackedBarChart` (it lists each part's amount and share), a tone per part when the parts are states | Figures that add up to a total |
| A trend, four series at most | `LineChart` or `AreaChart` | A table of dates |
| Named amounts | `HorizontalBarChart`: one series is a ranked list, a figure at each bar's end. `BarChart` for two series or more | A pie |
| A ratio against a limit | `Progress` | A figure reading 81 / 100 |
| Groups of one report | `Tabs`, the count in each label | Open Cards one under another |
| Details the answer does not need | `Accordion` | A long text first |
| Code, a command, a diff | `CodeBlock`, language "diff" for a diff | Fences inside text |
| One or two sentences | `TextContent` | A `Callout` for plain prose |
| Longer text that must stay text | `MarkDownRenderer` inside an `Accordion` | A long paragraph first |
| A picture saved on this machine | `Image` with its alt, in a `Table` cell with its `Tag` | A path in text |
| A follow-up, or a link | `Button` with `@ToAssistant("…")`, or `@OpenUrl("https://…")` in variant tertiary | "Let me know if you want…", a raw address |

## Words

- **Write fragments, not sentences**, everywhere but the verdict. A cell reads "Scans files up to 2 GiB, not 4 GB", not "I noticed that the scanner only handles files up to 2 GiB".
- **The verdict's title is a few words**, 64 characters at most: what happened, or what to do. Its description is a sentence or two.
- **Lead with the identifier**: the ticket, the file, the test, the endpoint the user would search for.
- **A status is a Tag**, one or two words, never a sentence: "Failed", "Needs review", "Slow". A column of status words typed as plain text draws a warning.
- **Real figures, with their units**: "98 ms", "0.4%", "+12 since main". Give a figure as a number, or as a string when it carries a unit: `MetricIndicatorInline(412, "tests")`, `MetricIndicatorInline("48 s", "duration")`. Its note is a label of one to three words, never a clause. In `TextContent` a figure is a string.
- **Never repeat the title.** The header shows it; a first heading that says it again draws a warning.
- Sentence case, no exclamation marks, no emoji, no "Here is" or "Overall".

## Colour

A colour is news: give a `Tag` or a `Callout` a variant only when the value is good or bad news; a plain count stays plain. A `Tag` says its state in words, so colour is never the only signal. One verdict stands out; two `Callout` are the most an output holds. Charts colour themselves.

## Layout

- **One root `Stack`**, its sections in the order the user needs them: the verdict, the figures, the detail, the next step. Stop as soon as the user has what they need.
- **A `Table` row is one line to read across.** Its first column names the row, its cells are fragments, and five columns are the most. At the node's width, columns of sentences fold under the row's name, each with its column's label: keep two at most. It sorts by a click on a header and folds past 10 rows, showing 8: give all the rows, ordered by what matters.
- **More than three open Cards** become `Tabs`, each tab with its count in the label ("Failing · 3"), the group that needs action first, or an `Accordion`.
- **Images are thumbnails** (160 pixels wide unless you give a width) that the user clicks to enlarge. The path is absolute and local, with forward slashes: a png, jpg, jpeg, webp or gif of 20 MB at most. Always give the alt text. Twelve at most show at once.
- **Charts have a title**: an `InlineHeader` above, saying what is measured and in what unit; name each series with its unit ("p95 ms"). Three bars or more: one or two are figures. Two charts at most outside `Tabs`.

## Not available

Nothing is typed into an output and nothing in it runs by itself: no forms, inputs, variables, Query, Mutation, modals or carousels, no pictures from a web address, and no action but `@ToAssistant("a message for your terminal")` and `@OpenUrl("https://…")`. A program that uses them is refused, with the reason.

## Updating

While work runs, call show_output again without output: the same output updates in place. Keep its title and structure and change the figures, so the user's eye finds the same place. Use new: true only for a second, different result. A clicked button reads "Sent" and stays so: a new follow-up is a new label or message.

## Good and bad outputs

Each good example passes show_output with no warning; each bad one draws warnings.

**Good**: a test run. The verdict, four figures, the failures in a table, the slow files folded away, the next step.

```openui
root = Stack([verdict, figures, failing, slow, next])
verdict = Callout("error", "Not ready to merge", "Three tests fail in the output node: a class name changed.")
figures = Stack([MetricIndicatorInline(409, "passed"), MetricIndicatorInline(3, "failed"), MetricIndicatorInline(4, "skipped"), MetricIndicatorInline("48 s", "duration")], "row", "l", null, null, true)
failing = Table([Col("Test", ["shows its title", "colours a figure", "splits a bar"]), Col("Status", [Tag("Failed", "danger"), Tag("Failed", "danger"), Tag("Failed", "danger")]), Col("Time, ms", [412, 88, 61], "number")])
slow = Accordion([AccordionItem("slow", "Slowest files", [bars])])
bars = BarChart(["legibility", "focus", "motion", "library"], [Series("Time, ms", [4210, 2890, 1900, 1240])])
next = Button("Fix the three tests", @ToAssistant("Fix the three failing tests in the output node"), "secondary")
```

**Good**: work in progress, a plan with its statuses, updated in place as it runs.

```openui
root = Stack([verdict, progress, plan])
verdict = TextCallout("info", null, "34 of 120 files are migrated; the legacy ORM files wait for your call.")
progress = Progress(34, 120, "Files migrated")
plan = Steps([StepsItem("Rewrite the queries", "api/users.ts and api/orders.ts", "done"), StepsItem("Move the tests", "vitest, 412 passing", "active"), StepsItem("Legacy ORM files", "needs a decision from you", "waiting"), StepsItem("Delete the old client", "after the tests move", "todo")])
```

**Good**: a comparison. The verdict, the criteria in a table with a Tag per answer, the size of each change as a chart.

```openui
root = Stack([verdict, criteria, sizes])
verdict = Callout("success", "Round per line wins", "Same totals as the receipt, and one place to change in totals.ts.")
criteria = Table([Col("Criterion", ["Matches the receipt", "Files touched", "Migration"]), Col("Per line", [Tag("Yes", "success"), 2, Tag("None", "success")]), Col("Per order", [Tag("No", "danger"), 5, Tag("Needed", "warning")])])
sizes = Stack([InlineHeader("Size of the change, lines"), HorizontalBarChart(["Per line", "Per order", "Rewrite the money type"], [Series("Lines", [38, 164, 910])])])
```

**Bad**: a terminal pasted into a box. A paragraph, a list of sentences: the user has to read all of it to learn that three things need fixing.

```openui-bad
root = Stack([intro, issues])
intro = TextContent("I went through the whole codebase and looked at every module to see how the output node renders its components. Overall the code is in decent shape but there are a number of issues that need attention, which I list below in detail so you can decide what to do about each of them one by one. Some are small and some are larger, so I would go through them in order.")
issues = MarkDownRenderer("- The table component does not handle very wide content well when the node is narrow\n- Figures do not have consistent heights when only some have a note\n- The callout icon is not always aligned with the first line of its text")
```

Instead: a `Callout` ("Three layout issues", one sentence), then a `Table` of the three, a `Tag` for each severity.

**Bad**: everything shouts. Three verdicts and six figures: nothing stands out.

```openui-bad
root = Stack([a, b, c, figures])
a = Callout("error", "Build failed", "The build step exited with 1.")
b = Callout("warning", "Coverage dropped", "71%, from 84%.")
c = Callout("success", "Lint passed", "No findings.")
figures = Stack([MetricIndicatorInline(412, "tests"), MetricIndicatorInline(3, "failed"), MetricIndicatorInline(0, "lint"), MetricIndicatorInline("71%", "coverage"), MetricIndicatorInline("1.2 MB", "bundle"), MetricIndicatorInline("48 s", "time")], "row")
```

Instead: one error `Callout` for the build, the other two as labels in a `TagBlock`, and the four figures that matter.

## Before you call show_output

- Does the first screen say what happened and whether the user has to act?
- Is every status a `Tag` with a word, every figure a number with its unit?
- Is there one verdict, and everything else quiet?
- Is the detail behind a click, and would you rather look at this than read your terminal?
