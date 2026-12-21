import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { fn } from "storybook/test";
import { EngineRow, RemoveEngineDialog, sayRemoved } from "./EngineGroup";

/** General › Chat engine: the row, the question before the engine is removed, and why nothing was. Nothing is removed. */
const meta = {
  title: "Settings/Chat engine",
  component: RemoveEngineDialog,
  args: { removal: { step: "ask" }, onClose: fn(), onRemove: fn() },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof RemoveEngineDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

const row = (here: boolean): Story => ({
  render: () => (
    <div className="dp-glass-strong m-4 max-w-xl rounded-xl p-6 text-dp-text">
      <EngineRow here={here} onOpen={fn()} />
    </div>
  ),
});

export const Row: Story = row(true);
export const RowOnceRemoved: Story = row(false);

export const Question: Story = {};
export const Removing: Story = { args: { removal: { step: "removing" } } };
export const ChatsAtWork: Story = {
  args: {
    removal: {
      step: "busy",
      chats: 2,
      commands: [
        { chat: "Keep the sign-in redirect on this site", command: "pnpm dev --port 5173 --host --strictPort --config vite.example-project.config.ts" },
        { chat: "Add a session expiry", command: "node server.js\u202E --watch" },
      ],
    },
  },
};
export const BeingDownloaded: Story = { args: { removal: { step: "busy", chats: 0, commands: [] } } };
export const CouldNotTell: Story = { args: { removal: { step: "failed", error: new Error("engine-failed: the list of chats did not come") } } };

function Said({ stayed }: { stayed: readonly string[] }) {
  useEffect(() => sayRemoved(stayed), [stayed]);
  return null;
}
const STAYED = ["C:\\Users\\quill\\AppData\\Local\\example-project\\engine-programs\\0.1.16-1f2e3d4c"];

export const Removed: Story = { render: () => <Said stayed={[]} /> };
export const SomeFoldersStayed: Story = { render: () => <Said stayed={STAYED} /> };
