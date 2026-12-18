import type { Meta, StoryObj } from "@storybook/react-vite";
import { useEffect } from "react";
import { toast } from "sonner";
import { EXAMPLE_AGENTS, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { crowdMark, toastNews } from "./newsToast";

/** Shows the toasts once the toaster is there, and takes them away with the story. */
function News({ show }: { show: () => void }) {
  useEffect(() => {
    const timer = setTimeout(show, 50);
    return () => {
      clearTimeout(timer);
      toast.dismiss();
    };
  }, []);
  return <div className="h-[260px]" />;
}

const STAY = { duration: Infinity };
const action = { label: "Undo", onClick: () => undefined };

const meta = {
  title: "Agents/NewsToast",
  parameters: { docs: { story: { height: "260px" } }, ...withFixtures({ agents: EXAMPLE_AGENTS }) },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** `toastNews`: what an agent did, under its CLI's mark. */
export const Default: Story = {
  render: () => <News show={() => toastNews("t-hulk", "Sign-in rework", { ...STAY, id: "news", description: "Hulk · moved to Done" })} />,
};

/** With an Undo. */
export const WithUndo: Story = {
  render: () => <News show={() => toastNews("t-wanda", "Docs check", { ...STAY, id: "news", description: "Wanda · added to the board", action })} />,
};

/** A long name, cut to one line, and two lines of who did what at most. */
export const LongText: Story = {
  render: () => <News show={() => toastNews("t-loki", LONG_TEXT, { ...STAY, id: "news", description: `Loki · ${LONG_TEXT}`, action })} />,
};

/** `crowdMark`: news from several agents at once. */
export const Crowd: Story = {
  render: () => <News show={() => toastNews("t-hulk", "6 changes", { ...STAY, id: "news", description: "Hulk, Thor and Wanda", icon: crowdMark(), action })} />,
};
