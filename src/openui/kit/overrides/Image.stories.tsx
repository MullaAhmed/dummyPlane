import type { Meta, StoryObj } from "@storybook/react-vite";
import { fails, withFixtures } from "@sb/fixtures";
import { imageFrame, program } from "@sb/fixtures/nodes-program";

const meta = {
  title: "Outputs/Image",
  parameters: {
    ...withFixtures({ ipc: { read_output_image: ({ path }) => (String(path).includes("gone") ? fails("notFound", "No such file.") as () => never : () => imageFrame(String(path).includes("out") ? "Signed out" : "Sign in"))() } }),
    docs: { story: { height: "320px" } },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** A picture saved on this machine, a thumbnail the user enlarges. */
export const LocalFile: Story = program(`root = Stack([Image("The sign-in page", "D:/shots/sign-in.png", "Sign-in, dark palette", 240)])`);
/** In a Table cell beside its status. */
export const InATable: Story = program(`root = Stack([Table([Col("Screen", [Image("Sign-in", "D:/shots/sign-in.png", null, 120), Image("Sign-out", "D:/shots/sign-out.png", null, 120)]), Col("Status", [Tag("Passed", "success"), Tag("Failed", "danger")])])])`);
/** A file that is not there. */
export const NotFound: Story = program(`root = Stack([Image("Missing shot", "D:/shots/gone.png")])`);
