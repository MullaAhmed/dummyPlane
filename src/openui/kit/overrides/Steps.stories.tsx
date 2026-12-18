import type { Meta, StoryObj } from "@storybook/react-vite";
import { program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Steps",
  parameters: { docs: { story: { height: "460px" } } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each status. */
export const Statuses: Story = program(`root = Stack([Steps([StepsItem("Rewrite the redirect", "src/auth/redirect.ts", "done"), StepsItem("Move the tests", "vitest, 412 passing", "active"), StepsItem("Old helper", "needs a decision from you", "waiting"), StepsItem("End-to-end run", "the runner did not start", "failed"), StepsItem("Delete the old client", "after the tests move", "todo")])])`);
/** Without statuses. */
export const Plain: Story = program(`root = Stack([Steps([StepsItem("Read the auth code", "Two files."), StepsItem("Patch the guard", "Keep the query."), StepsItem("Run the tests", "vitest")])])`);
/** Long titles and details wrap. */
export const LongText: Story = program(`root = Stack([Steps([StepsItem("Rework the sign-in flow end to end, the email and password endpoints and the session cookie", "The page and its errors, then an end-to-end test that signs in, signs out and signs in again.", "active")])])`, 320);
