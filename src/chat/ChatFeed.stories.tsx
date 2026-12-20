import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { inPane } from "@sb/fixtures/settings";
import { turnsOf } from "@/engine/code/changes";
import { feedOf } from "@/engine/feed";
import { emptyChat, type ChatEntry, type ChatState } from "@/engine/reducer";
import { blocksOf } from "./blocks";
import { ChatFeed } from "./ChatFeed";
import { turnLines } from "./turnLines";

const message = (id: string, role: "user" | "assistant", run: number, text: string): ChatEntry => ({ kind: "message", id, role, text, streaming: false, run, at: 0 });
const checkpoint = (turn: number, files: number) => ({
  id: `cp-${turn}`,
  appRunOrdinal: turn,
  runId: `run-${turn}`,
  status: "ready",
  files: Array.from({ length: files }, (_, i) => ({ path: `f${i}`, kind: "modified", additions: 1, deletions: 0 })),
});
const run = (ordinal: number) => ({ id: `run-${ordinal}`, ordinal, status: "completed", begun: true });
const chat: ChatState = {
  ...emptyChat,
  launched: true,
  entries: [
    message("q1", "user", 1, "The sign-in link can send people to another site. Keep them on ours."),
    message("a1", "assistant", 1, "The redirect took any address. It now takes a path of this site only, and falls back to the home page."),
    message("q2", "user", 2, "Does a session that ran out still count as signed in?"),
    message("a2", "assistant", 2, "Yes, it did. The check now looks at the expiry too, and a test covers both."),
  ],
  runs: { "run-1": run(1), "run-2": run(2) },
  records: { ...emptyChat.records, checkpoints: { "cp-1": checkpoint(1, 3), "cp-2": checkpoint(2, 1) } },
};
const rows = feedOf({ state: chat });

/** The conversation, each answer that ended a turn with changes followed by its line. */
const meta = {
  title: "Chat/Turn line",
  component: ChatFeed,
  args: {
    blocks: blocksOf(rows, new Map()),
    undrawn: 0,
    turnLines: turnLines(rows, turnsOf(chat)),
    outcomeOf: () => "waiting",
    stepFailed: () => false,
    canGoBack: () => false,
    openStep: () => Promise.resolve(null),
    goBack: () => Promise.resolve(true),
    sendAgain: fn(),
    discard: fn(),
    openTurn: fn(),
  },
  decorators: [
    (Story) => (
      <div className="p-4">
        <Story />
      </div>
    ),
    inPane(420, 620),
  ],
} satisfies Meta<typeof ChatFeed>;

export default meta;

export const InTheConversation: StoryObj<typeof meta> = {};
