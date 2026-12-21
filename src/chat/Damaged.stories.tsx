import type { Meta, StoryObj } from "@storybook/react-vite";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { answerConfirm } from "@/components/confirm";
import { DamagedPane } from "./Damaged";

/** The chats' database stops the engine: what every chat shows until the person answers. Nothing is put back here. */
const meta = {
  title: "Chat/Damaged chats",
  component: DamagedPane,
  parameters: { layout: "fullscreen" },
  beforeEach: () => () => answerConfirm(false),
  decorators: [
    (Story) => (
      <div className="dp-glass-strong m-4 flex h-110 flex-col rounded-xl text-dp-text">
        <Story />
        <ConfirmDialog />
      </div>
    ),
  ],
} satisfies Meta<typeof DamagedPane>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithACopy: Story = { args: { damaged: { copyAt: new Date(2026, 11, 19, 18, 40).getTime(), detail: "the database disk image is malformed" } } };
export const NoCopy: Story = { args: { damaged: { copyAt: null, detail: "the database is gone" } } };
export const AskedOnceMore: Story = {
  args: WithACopy.args,
  play: () => document.querySelector<HTMLElement>("[data-begin-anew]")!.click(),
};
