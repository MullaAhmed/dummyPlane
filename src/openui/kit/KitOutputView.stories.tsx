import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { BROKEN_UI, REPORT_UI } from "@sb/fixtures/nodes-outputs";
import KitOutputView from "./KitOutputView";

const meta = {
  title: "Outputs/KitOutputView",
  component: KitOutputView,
  args: { text: REPORT_UI },
  render: (args) => (
    <div className="w-[528px] rounded-xl border border-dp-line bg-dp-surface p-4 text-dp-text">
      <KitOutputView {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "520px" } } },
} satisfies Meta<typeof KitOutputView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What GeneratedText loads for OpenUI Lang. */
export const Program: Story = {};
/** A program with errors: what parsed, a line that says some did not. */
export const WithErrors: Story = { args: { text: BROKEN_UI }, parameters: { docs: { story: { height: "260px" } } } };
/** "Show source" opened under it. */
export const ErrorsSource: Story = {
  ...WithErrors,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: /source/i }));
  },
};
/** A text that does not parse to a root reads as Markdown. */
export const NotAProgram: Story = { args: { text: "root = but not a program" }, parameters: { docs: { story: { height: "120px" } } } };
