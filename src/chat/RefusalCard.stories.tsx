import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { RefusalCard } from "./RefusalCard";

/** Something picked for a chat is not on this PC: what stands over its message field until the person answers. */
const meta = {
  title: "Chat/Picked and missing",
  component: RefusalCard,
  args: { refusal: { missing: [{ kind: "skill", name: "review" }, { kind: "mcpServer", name: "example-docs" }, { kind: "plugin", name: "release-kit" }], why: null }, goOnWithout: fn(async () => "missing" as const), tryAgain: fn(async () => "missing" as const) },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong m-4 max-w-2xl rounded-xl p-4 text-dp-text">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RefusalCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Several: Story = {};
export const One: Story = { args: { refusal: { missing: [{ kind: "skill", name: "review" }], why: null } } };
export const PresetUnreadable: Story = { args: { refusal: { missing: [], why: "its preset Reviewer could not be read" } } };
export const StillMissing: Story = { play: () => document.querySelector<HTMLElement>("[data-try-picks]")!.click() };
