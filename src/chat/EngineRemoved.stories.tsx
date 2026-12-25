import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { feedOf } from "@/engine/feed";
import { emptyChat, type ChatEntry, type ChatState } from "@/engine/reducer";
import { ChatBody } from "./ChatBody";
import type { ChatShown } from "./shown";

const message = (id: string, role: "user" | "assistant", text: string): ChatEntry => ({ kind: "message", id, role, text, streaming: false, run: 1, at: 0 });
const chat: ChatState = {
  ...emptyChat,
  launched: true,
  entries: [
    message("q1", "user", "The sign-in link can send people to another site. Keep them on ours."),
    message("a1", "assistant", "The redirect took any address. It now takes a path of this site only, and falls back to the home page."),
  ],
};
const SHOWN: ChatShown = {
  name: "Quill",
  link: { state: "removed" },
  rows: feedOf({ state: chat }),
  phase: "idle",
  approvals: [],
  questions: [],
  secrets: [],
  outcomeOf: () => "waiting",
  stepFailed: () => false,
  canGoBack: () => false,
  queued: [],
  errors: [],
  draft: "Now add a test for it",
  files: [],
  model: "claude-sonnet-5-6",
  mode: "auto",
  threadMode: "auto",
};
const no = () => Promise.resolve(false);
const ACTIONS = {
  setDraft: fn(),
  send: fn(),
  attach: fn(),
  retryFile: fn(),
  removeFile: fn(),
  pasted: fn(),
  stop: fn(),
  setModel: fn(),
  setEffort: fn(),
  setMode: fn(),
  goOnWithout: () => Promise.resolve("missing" as const),
  tryPicksAgain: () => Promise.resolve("missing" as const),
  answer: no,
  answerQuestion: no,
  dismissQuestion: no,
  sendSecret: () => Promise.resolve(),
  goBack: no,
  openStep: () => Promise.resolve(null),
  sendAgain: fn(),
  discard: fn(),
  retry: fn(),
  close: fn(),
  queue: { edit: no, remove: no, move: no, steer: no, resume: no },
};

/** A chat once the person removed the engine: its words stay, and its next message downloads it again. */
const meta = {
  title: "Chat/Engine removed",
  component: ChatBody,
  args: { shown: SHOWN, actions: ACTIONS },
  parameters: { width: 720 },
  decorators: [
    (Story, { parameters }) => (
      <section className="dp-glass-strong m-4 flex flex-col overflow-hidden rounded-xl text-dp-text" style={{ height: 420, width: parameters.width }}>
        <Story />
      </section>
    ),
  ],
} satisfies Meta<typeof ChatBody>;

export default meta;
type Story = StoryObj<typeof meta>;

export const InTheChatView: Story = {};
/** As narrow as a card on the canvas: the line is whole. */
export const OnACard: Story = { parameters: { width: 400 } };
export const Downloading: Story = { args: { shown: { ...SHOWN, link: { state: "getting", step: "download", share: 0.4 } } } };
