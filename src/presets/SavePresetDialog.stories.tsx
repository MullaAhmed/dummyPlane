import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { requestUi } from "@/commands/uiRequests";
import { withFixtures } from "@sb/fixtures";
import { SavePresetDialog } from "./SavePresetDialog";
import { presetsStore } from "./store";

/** Only the palette's "Save as preset" opens it: the story asks for it as the command does. */
const open = () => requestUi({ kind: "savePreset" });

const meta = {
  title: "Presets/SavePresetDialog",
  component: SavePresetDialog,
  parameters: {
    docs: { story: { height: "420px" } },
    ...withFixtures({
      apply: () => {
        presetsStore.setState({ loaded: true, presets: [{ id: "tp1", name: "Review team", savedAt: Date.parse("2026-12-10T10:00:00Z"), groups: [], fleets: [] }] });
        open();
      },
    }),
  },
} satisfies Meta<typeof SavePresetDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A name to give the team on the canvas. */
export const Open: Story = {};

/** The name of one saved already: said before it is replaced. */
export const Replaces: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement.ownerDocument.body).findByRole("textbox"), "review team");
  },
};
