import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { WebAccessView } from "./WebAccessSection";

/** Settings › Web access: off, on with nobody paired, and on with two browsers. */
const meta = {
  title: "Settings/Web access",
  component: WebAccessView,
  args: { url: null, browsers: [], busy: false, onToggle: fn(), onOpen: fn(), onCopy: fn(), onRemove: fn() },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong m-4 flex max-w-xl flex-col gap-6 rounded-xl p-6 text-dp-text">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof WebAccessView>;

export default meta;
type Story = StoryObj<typeof meta>;

const url = "http://dummyplane.localhost:4680";

export const Off: Story = {};
export const TurningOn: Story = { args: { busy: true } };
export const On: Story = { args: { url } };
export const Paired: Story = {
  args: {
    url,
    browsers: [
      { id: "1", name: "Chrome", paired: 0, seen: Date.now(), connected: true },
      { id: "2", name: "Firefox", paired: 0, seen: Date.now() - 26 * 3_600_000, connected: false },
    ],
  },
};
