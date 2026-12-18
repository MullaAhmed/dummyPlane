import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Callout",
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Information: its title a few words, then a sentence. */
export const Info: Story = program(`root = Stack([Callout("info", "Waiting on your call", "The legacy files wait for your decision.")])`);
/** Good news. */
export const Success: Story = program(`root = Stack([Callout("success", "All checks pass", "412 tests, no lint findings, the build succeeds.")])`);
/** Something to watch. */
export const Warning: Story = program(`root = Stack([Callout("warning", "Coverage dropped", "71%, from 84% on main.")])`);
/** Needs the user. */
export const Danger: Story = program(`root = Stack([Callout("danger", "The build failed", "The build step exited with 1.")])`);
/** `error` reads as `danger`. */
export const ErrorVariant: Story = program(`root = Stack([Callout("error", "Not ready to merge", "Three tests fail.")])`);
/** A note. */
export const Neutral: Story = program(`root = Stack([Callout("neutral", "Nothing changed", "The lint sweep found no work.")])`);
/** A long title and description wrap. */
export const LongText: Story = program(`root = Stack([Callout("warning", "Rework the sign-in flow end to end before the release branch is cut", "The email and password endpoints, the session cookie, the page and its errors, then an end-to-end test that signs in, signs out and signs in again.")])`);
/** In a narrow node. */
export const Narrow: Story = program(`root = Stack([Callout("success", "All checks pass", "412 tests, no lint findings.")])`, 280);
/** TextCallout: one line, no title, in each tone. */
export const TextCalloutTones: Story = program(`root = Stack([a, b, c, d, e])
a = TextCallout("neutral", null, "Nothing to report.")
b = TextCallout("info", null, "34 of 120 files are migrated.")
c = TextCallout("success", null, "The redirect keeps its query.")
d = TextCallout("warning", null, "Two tests are skipped.")
e = TextCallout("danger", null, "The migration was rolled back.")`);
/** TextCallout with a title. */
export const TextCalloutTitled: Story = program(`root = Stack([TextCallout("info", "Note", "The cookie lasts 30 days.")])`);
