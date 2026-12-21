import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { UnsavedDialog } from "./UnsavedDialog";

const meta = {
  title: "Studio/UnsavedDialog",
  component: UnsavedDialog,
  args: { file: "src/auth/session.ts", saving: false, onAnswer: () => {} },
  parameters: { docs: { story: { height: "360px" } } },
} satisfies Meta<typeof UnsavedDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Save, leave or stay. */
export const Asked: Story = {};
/** Saving. */
export const Saving: Story = { args: { saving: true } };
/** Several files. */
export const Several: Story = { args: { file: "3 files" } };
/** A long name. */
export const LongName: Story = { args: { file: `${LONG_TEXT}.ts` } };
