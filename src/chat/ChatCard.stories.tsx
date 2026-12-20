import type { Meta, StoryObj } from "@storybook/react-vite";
import { ask, CardStory, EVERYTHING, FINISHED, shownOf, WORKING } from "@sb/fixtures/chat";
import { NodeBox, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { chatStore } from "@/engine/chatStore";
import stream from "@/engine/fixtures/thread-stream.json";
import { applyItem, emptyChat } from "@/engine/reducer";
import { TerminalNode } from "@/nodes/terminal/TerminalNode";
import { chatPayload } from "@sb/fixtures/chat";

const meta = {
  title: "Chat/Card on the canvas",
  component: CardStory,
  parameters: { docs: { story: { height: "620px" } } },
} satisfies Meta<typeof CardStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const click = (canvas: HTMLElement, selector: string) => canvas.querySelector<HTMLElement>(selector)?.click();
const TEST_RUN = { id: "r1", kind: "command", text: "pnpm vitest run src/payments", cut: false, hidden: [] };

/** At work: the steps before are folded, the newest are in sight, the one under way last. */
export const Working: Story = { args: { chat: { rows: WORKING, phase: "running" } } };
/** Over: each run of steps is one line, and a failure on the way is said on it. */
export const Finished: Story = { args: { chat: { rows: FINISHED } } };
/** A run's steps opened, and one of them: what the command printed. */
export const StepOpened: Story = {
  args: { chat: { rows: FINISHED } },
  play: async ({ canvasElement }) => {
    click(canvasElement, '[data-work="done"]:nth-of-type(4) > button');
    await new Promise((done) => setTimeout(done, 100));
    click(canvasElement, "li[data-failed] > button");
  },
};
/** It asks to run a command: pinned over the field, the next request counted. */
export const Waiting: Story = { args: { chat: { rows: WORKING.slice(0, 3), phase: "running", approvals: [TEST_RUN, { ...TEST_RUN, id: "r2" }] } } };
/** What a screen cannot show of a request is said before Allow. */
export const HiddenCharacters: Story = { args: { chat: { rows: WORKING.slice(0, 3), phase: "running", approvals: [{ ...TEST_RUN, text: "rm -rf build⟨U+202E⟩ # gpj.sj", hidden: ["U+202E"] }] } } };
/** Written while it works: Enter sends next, Send now hands it over. Two messages wait their turn. */
export const Queued: Story = {
  args: {
    chat: {
      rows: WORKING,
      phase: "running",
      draft: "Does production do this too?",
      queued: [
        { runId: "q1", messageId: "m1", text: "Keep the old ?redirect= links working too", held: false },
        { runId: "q2", messageId: "m2", text: "Then update the notes in docs/auth.md with what changed and why, and link the test", held: false },
      ],
    },
  },
};
/** Stopped with a message waiting: nothing moves until it is resumed. */
export const OnHold: Story = { args: { chat: { rows: FINISHED.slice(0, 3), phase: "interrupted", queued: [{ runId: "q1", messageId: "m1", text: "Keep the old ?redirect= links working too", held: true }] } } };
/** A plan, sub-agents, a request that was answered, and a line of the engine's own. */
export const EveryRow: Story = { args: { chat: { rows: EVERYTHING, phase: "running" } } };
/** Nothing said yet. */
export const Empty: Story = { args: { chat: { rows: [] } } };
/** The engine was lost for a moment: the words stay, and nothing can be sent. */
export const Reconnecting: Story = { args: { chat: { rows: FINISHED, link: { state: "reconnecting" }, draft: "Half a thought" } } };
/** A message that did not arrive. */
export const NotSent: Story = { args: { chat: { rows: [...FINISHED.slice(0, 3), ask("q2", "Keep the old links working too", { pending: true, unsent: true })] } } };
/** The engine on its way to this PC, once. */
export const GettingTheEngine: Story = { args: { chat: { link: { state: "getting", step: "download", share: 0.42 } } } };
/** Its size is not known yet. */
export const GettingNoSize: Story = { args: { chat: { link: { state: "getting", step: "download", share: null } } } };
export const CheckingTheEngine: Story = { args: { chat: { link: { state: "getting", step: "check", share: null } } } };
export const CouldNotGetIt: Story = { args: { chat: { link: { state: "getFailed", reason: "The download stopped at 42 %: no connection to the internet" } } } };
export const EngineMissing: Story = { args: { chat: { link: { state: "missing", path: "C:/Users/me/AppData/Roaming/dummyPlane/engine/engine.exe" } } } };
export const OutOfReach: Story = { args: { chat: { link: { state: "error", message: "The engine did not answer within 30 s" } } } };
export const Starting: Story = { args: { chat: { link: { state: "connecting" } } } };
/** The narrowest a node gets, with everything that can be at its foot. */
export const Narrow: Story = { args: { width: 320, height: 520, chat: { rows: WORKING, phase: "running", draft: "And the mobile page?", queued: [{ runId: "q1", messageId: "m1", text: "Keep the old ?redirect= links working too", held: false }] } } };

/** A real chat recorded with the engine, through the app's own node: what the stories above draw by hand, read for real. */
export const Recorded: Story = {
  args: { chat: shownOf() },
  render: () => (
    <NodeBox width={480} height={560}>
      <TerminalNode nodeId="recorded-chat" />
    </NodeBox>
  ),
  parameters: {
    fixtures: {
      apply: () => {
        seedRecords({ "recorded-chat": nodeRecord("terminal", chatPayload("Storm", "claude-haiku-5-5")) });
        chatStore.getState().update("recorded-chat", () => (stream as unknown[]).reduce(applyItem, emptyChat) as typeof emptyChat);
        chatStore.getState().setLink("recorded-chat", { state: "ready" });
        // No engine here: the link keeps the state the story gave it.
        const keep = chatStore.getState().setLink;
        chatStore.setState({ setLink: (id, link) => (id === "recorded-chat" ? undefined : keep(id, link)) });
      },
    },
  },
};
