import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { inPane } from "@sb/fixtures/settings";
import { feedOf } from "@/engine/feed";
import { emptyChat, type ChatEntry, type ChatState } from "@/engine/reducer";
import { withVisits } from "@/engine/visits";
import { blocksOf } from "./blocks";
import { ChatFeed } from "./ChatFeed";

const message = (id: string, role: "user" | "assistant", run: number, text: string): ChatEntry => ({ kind: "message", id, role, text, streaming: false, run, at: 0 });
const run = (ordinal: number, startedAt: string) => ({ id: `run-${ordinal}`, ordinal, status: "completed", begun: true, startedAt });
const chat: ChatState = {
  ...emptyChat,
  launched: true,
  entries: [
    message("q1", "user", 1, "The sign-in link can send people to another site. Keep them on ours."),
    message("a1", "assistant", 1, "The redirect took any address. It now takes a path of this site only."),
    message("q2", "user", 2, "Thanks. Does the password reset page do the same?"),
    message("a2", "assistant", 2, "It did. It now goes through the same check, and a test covers it."),
  ],
  runs: { "run-1": run(1, "2026-12-22T14:00:00.000Z"), "run-2": run(2, "2026-12-22T16:00:00.000Z") },
};
const SAID = "> add a test for the expired session\nThe test is in src/auth/session.test.ts: it fails before the change and passes after.\n> run the auth tests\n14 passed.";
const visits = [{ from: "2026-12-22T15:00:00.000Z", to: "2026-12-22T15:20:00.000Z", turns: 2, text: SAID }];

const rows = withVisits(feedOf({ state: chat }), chat, visits);

/** A conversation that went on in its terminal view for a while: one marked line where it did, what was said there folded under it. */
const meta = {
  title: "Chat/Visit to terminal view",
  component: ChatFeed,
  args: {
    blocks: blocksOf(rows, new Map()),
    undrawn: 0,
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
    inPane(420, 420),
  ],
} satisfies Meta<typeof ChatFeed>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Folded: the marker line, with its time and turns. */
export const Folded: Story = {};
/** Opened: the words of its turns, plain, under the marker. */
export const Opened: Story = {
  play: async ({ canvasElement }) => {
    canvasElement.querySelector("details")?.setAttribute("open", "");
  },
};
/** A visit that left no words (a CLI opened and closed): the marker alone, nothing to open. */
export const NoWords: Story = {
  args: { blocks: blocksOf(withVisits(feedOf({ state: chat }), chat, [{ ...visits[0], text: "", turns: 0 }]), new Map()) },
};
