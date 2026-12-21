import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Table",
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A status column of Tags. */
export const Tags: Story = program(`root = Stack([Table([Col("Test", ["keeps the query", "signs out", "locks after five tries", "shows the error"]), Col("Status", [Tag("Failed", "danger"), Tag("Passed", "success"), Tag("Slow", "warning"), Tag("Skipped", "neutral")]), Col("Time, ms", [412, 88, 61, 9], "number")])])`);
/** Past ten rows: eight, then a button for the rest. Click a header to sort. */
export const Folded: Story = program(`root = Stack([Table([Col("File", ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts", "g.ts", "h.ts", "i.ts", "j.ts", "k.ts", "l.ts"]), Col("Lines", [40, 12, 310, 8, 96, 204, 33, 71, 18, 150, 2, 64], "number")])])`);
/** Columns of prose fold under the row's name where they do not fit. */
export const ProseFolds: Story = program(`root = Stack([Table([Col("Change", ["redirect.ts", "session.ts"]), Col("Before", ["The query was dropped when the page reloaded after the sign-in.", "The cookie lasted the browser session only."]), Col("After", ["The query and hash are kept, and only a path of this site is followed.", "The cookie lasts thirty days, renewed on use."])])])`);
/** In a narrow node. */
export const Narrow: Story = program(`root = Stack([Table([Col("Test", ["keeps the query", "signs out"]), Col("Status", [Tag("Failed", "danger"), Tag("Passed", "success")]), Col("Time, ms", [412, 88], "number")])])`, 300);
/** Cells with inline Markdown. */
export const Inline: Story = program(`root = Stack([Table([Col("Endpoint", ["\`POST /auth/sign-in\`", "\`POST /auth/sign-out\`"]), Col("Notes", ["**Rate limited**", "Ends the session"])])])`);
/** A header with no rows. */
export const NoRows: Story = program(`root = Stack([Table([Col("Test", []), Col("Status", [])])])`);
