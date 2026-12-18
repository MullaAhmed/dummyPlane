import { useEffect, type ReactNode } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { toast } from "sonner";
import { LONG_TEXT, exampleWorld, withFixtures } from "@sb/fixtures";
import { agentChanged, resetTellings, type AgentChange } from "@/agents/agentChanges";
import { toastNews } from "@/agents/newsToast";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorToast";
import { AppToaster } from "./AppToaster";
import { showDecisionToast } from "./DecisionToast";

/**
 * The story's decorator already mounts the app's toaster (as App.tsx does): a story only raises toasts, through the
 * helpers the app raises them with. News leaves by itself after a few seconds: "Show again" brings it back.
 */
function Toasts({ show, children }: { show: () => void; children?: ReactNode }) {
  const again = () => {
    toast.dismiss();
    resetTellings();
    setTimeout(show, 250);
  };
  useEffect(() => {
    // A tick later: the toaster is listening, and what the story before left has gone.
    const timer = setTimeout(show, 50);
    return () => {
      clearTimeout(timer);
      toast.dismiss();
      resetTellings();
    };
  }, [show]);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="outline" size="sm" onClick={again}>
        Show again
      </Button>
      {children}
    </div>
  );
}

const meta = {
  title: "Shell/AppToaster",
  component: AppToaster,
  parameters: {
    docs: { story: { height: "560px" } },
    ...withFixtures(exampleWorld()),
  },
} satisfies Meta<typeof AppToaster>;

export default meta;
type Story = StoryObj<typeof meta>;

const news = () => {
  toastNews("t-hulk", "Fix the sign-in redirect", { id: "news", description: "Hulk · moved to Done", duration: 600_000 });
};
/** News of what an agent did: its own mark, the thing on one line, then who did what. */
export const News: Story = { render: () => <Toasts show={news} /> };

const failure = () => {
  toastError("Could not push to origin", {
    error: new Error("remote: Permission to example-project.git denied (os error 5)\n    at push"),
    next: "Sign in to git again, then push",
  });
};
/** A failure with something to do next: the error's own words wait behind "Details". It stays until closed. */
export const Failure: Story = { render: () => <Toasts show={failure} /> };

const failureOpen = () => {
  failure();
  setTimeout(() => document.querySelector<HTMLElement>("[data-sonner-toast] [data-button]")?.click(), 300);
};
/** The same failure, its Details opened. */
export const FailureDetails: Story = { render: () => <Toasts show={failureOpen} /> };

const bare = () => {
  toastError("Could not read the project's notes", { error: "The system cannot find the path specified. (os error 3)" });
};
/** A failure with nothing to suggest: the detail shows at once, without the OS code. */
export const FailureDetailOnly: Story = { render: () => <Toasts show={bare} /> };

const question = () =>
  showDecisionToast("land", {
    title: "Land the sign-in mission?",
    description: "Its 3 commits go onto main; the worktree stays",
    action: { label: "Land", onClick: () => toast.dismiss("land") },
    cancel: { label: "Not now", onClick: () => toast.dismiss("land") },
  });
/** A question: the waiting edge, the answer that acts as a button. It stays until answered. */
export const QuestionCardToast: Story = { name: "Question card", render: () => <Toasts show={question} /> };

const change = (agentId: string, who: string, what: string, did: string): AgentChange => ({
  agentId,
  workspaceId: "w1",
  text: { who, what, did },
  undo: () => ({ done: true }),
});

const oneChange = () => agentChanged(change("t-hulk", "Hulk", "Sign-in endpoints", "moved to Done"));
/** One change an agent made to a board, with its Undo. */
export const AgentChangeOne: Story = { name: "Agent change", render: () => <Toasts show={oneChange} /> };

const counted = () => {
  agentChanged(change("t-hulk", "Hulk", "Sign-in endpoints", "moved to Done"));
  agentChanged(change("t-hulk", "Hulk", "Session cookie", "added"));
  agentChanged(change("t-hulk", "Hulk", "Error page", "renamed"));
};
/** The same agent's next changes join its toast, which counts them: "Undo all" takes them back, newest first. */
export const AgentChangesCounted: Story = { name: "Agent changes, counted", render: () => <Toasts show={counted} /> };

const crowd = () => {
  agentChanged(change("t-hulk", "Hulk", "Sign-in endpoints", "moved to Done"));
  agentChanged(change("t-thor", "Thor", "Session cookie", "added"));
  agentChanged(change("t-wanda", "Wanda", "Docs check", "renamed"));
  agentChanged(change("t-storm", "Storm", "Lint sweep", "moved to Done"));
};
/** Past two agents telling at once, one toast counts them all. */
export const AgentChangesCrowd: Story = { name: "Agent changes, several agents", render: () => <Toasts show={crowd} /> };

const kinds = () => {
  toast.success("Linked the Gemini extension", { description: "New Gemini sessions use it", duration: 600_000 });
  toast.info("Already in this Fleet", { duration: 600_000 });
  toast.warning("Agent states are off", { description: "Claude Code's hooks could not be set", duration: 600_000 });
  toast.loading("Reading the project's tree…", { duration: 600_000 });
};
/** Each type's own mark, in its status colour: success, info, warning, loading. */
export const Types: Story = { render: () => <Toasts show={kinds} /> };

const long = () => {
  toastNews("t-nehemia", LONG_TEXT, { id: "long", description: `Nehemia · ${LONG_TEXT}`, duration: 600_000 });
  toastError(`Could not rename the workspace to “${LONG_TEXT}”`, { error: LONG_TEXT.repeat(3) });
};
/** Long words: the title is cut at two lines, the detail at three. */
export const LongWords: Story = { render: () => <Toasts show={long} /> };

const stack = () => {
  question();
  failure();
  news();
  counted();
  toast.success("Committed 4f2a9c1", { duration: 600_000 });
};
/** Several at once: the newest four, and the question is never counted out. */
export const Stack: Story = { render: () => <Toasts show={stack} />, parameters: { docs: { story: { height: "720px" } } } };
