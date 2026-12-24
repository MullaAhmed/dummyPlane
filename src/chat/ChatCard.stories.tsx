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
const focusField: Story["play"] = async ({ canvasElement }) => {
  const field = canvasElement.querySelector("textarea")!;
  // After its words, as when they were typed.
  field.setSelectionRange(field.value.length, field.value.length);
  field.focus();
  await new Promise((done) => setTimeout(done, 200));
};
/** A slash at the start of a message: the chat's commands and skills. */
export const Commands: Story = { args: { chat: { rows: FINISHED, draft: "/" } }, play: focusField };
/** Narrowed by what is typed after it. */
export const CommandsNarrowed: Story = { args: { chat: { rows: FINISHED, draft: "/re" } }, play: focusField };
/** In the narrowest card. */
export const CommandsNarrow: Story = { args: { width: 320, height: 300, chat: { rows: FINISHED, draft: "/" } }, play: focusField };
/** Something written while it asks: sending it denies the request, and the field says so. */
export const WaitingAndWriting: Story = { args: { chat: { rows: WORKING.slice(0, 3), phase: "running", approvals: [TEST_RUN], draft: "Run only the totals tests" } } };
/** dummyPlane's own guard asks: its reason in full, and no leave for the rest of the chat. */
export const Guarded: Story = {
  args: { chat: { rows: WORKING.slice(0, 3), phase: "running", approvals: [{ id: "g1", kind: "command", text: "rm -rf D:/Projects/example-project-old", cut: false, hidden: [], guarded: true, reason: "This deletes a folder outside the one the chat works in, with all it holds" }] } },
};
/** It asks a question, with choices and room for one's own words. */
export const Question: Story = {
  args: {
    chat: {
      rows: WORKING.slice(0, 3),
      phase: "running",
      questions: [
        {
          requestId: "q1",
          threadId: "t",
          viaMessage: false,
          questions: [
            {
              id: "where",
              header: "After sign-in",
              question: "Where should a person land when the page they asked for is gone?",
              options: [
                { label: "The dashboard", description: "What the old sign-in page did" },
                { label: "A page that says it is gone", description: "With a link to the dashboard" },
              ],
            },
          ],
        },
      ],
    },
  },
  play: async ({ canvasElement }) => click(canvasElement, 'input[type="radio"]'),
};
/** It needs a secret: typed masked, out of the conversation. */
export const Secret: Story = { args: { chat: { rows: WORKING.slice(0, 3), phase: "running", secrets: [{ id: "s1", label: "STAGING_TOKEN", reason: "To call the staging server in the sign-in tests.", placeholder: "Paste the token", status: "pending" }] } } };
/** Files that go with the message: up, on its way, and failed with its reason. */
export const Files: Story = {
  args: {
    chat: {
      rows: FINISHED.slice(0, 1),
      draft: "This is what I see after signing in",
      files: [
        { id: "f1", name: "after-sign-in.png", state: { status: "ready", uploadedId: "u1" } },
        { id: "f2", name: "network.har", state: { status: "uploading", progress: 0.62 } },
        { id: "f3", name: "recording.mov", state: { status: "failed", reason: "Files go up to 50 MB" } },
      ],
    },
  },
};
/** Before it goes back to a message: what leaves the chat, and what stays. */
export const GoBack: Story = {
  args: { chat: { rows: [ask("q1", "The redirect after sign-in loops back to /login. Find why and fix it.", { files: [{ id: "u1", type: "image", name: "after-sign-in.png", mimeType: "image/png", sizeBytes: 4e5 }] }), ...FINISHED.slice(1)], canGoBack: () => true } },
  play: async ({ canvasElement }) => click(canvasElement, 'button[aria-label="Go back to before this message"]'),
};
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
const BATMAN = "[dummyPlane] Message from Batman (a linked agent; answer with message_agent only if it calls for an answer): ";
/** Who wrote what: the person at the right, other agents under their names, dummyPlane's own lines quiet. */
export const FromAgents: Story = {
  args: {
    chat: {
      rows: [
        ask("t1", "[dummyPlane · sub-agent of Batman] Make the sign-in page keep the page you came from.\n\n1. Read the guard.\n2. Encode the return path.\n3. Add a test for each case.\n4. Run the suite.\n5. Commit with the files named.\n6. Report.", { by: "agent" }),
        ...WORKING.slice(1),
        ask("t2", `${BATMAN}The mobile page has the same fault: fix it in the same commit.`, { by: "agent" }),
        ask("t3", "[dummyPlane] Joker reported (failed): the tests of the export do not pass on Windows", { by: "agent" }),
        ask("t4", "[dummyPlane] You have worked 28 min since you last changed your board.", { by: "agent" }),
        ask("t5", "Keep the old links working too"),
      ],
      phase: "running",
      queued: [{ runId: "q1", messageId: "m1", text: `${BATMAN}Stop after the tests`, by: "agent", held: false }, { runId: "q2", messageId: "m2", text: "And the footer", held: false }],
    },
  },
};

export const EveryRow: Story = { args: { chat: { rows: EVERYTHING, phase: "running" } } };
/** Nothing said yet. */
export const Empty: Story = { args: { chat: { rows: [] } } };
/** The engine was lost for a moment: the words stay, and nothing can be sent. */
export const Reconnecting: Story = { args: { chat: { rows: FINISHED, link: { state: "reconnecting" }, draft: "Half a thought" } } };
/** A message that did not arrive. */
export const PickedAndMissing: Story = { args: { chat: { rows: FINISHED.slice(0, 3), draft: "Now the mobile page", refusal: { missing: [{ kind: "skill", name: "review" }, { kind: "mcpServer", name: "example-docs" }], why: null } } } };
export const NotSent: Story = { args: { chat: { rows: [...FINISHED.slice(0, 3), ask("q2", "Keep the old links working too", { pending: true, unsent: true })] } } };
/** The engine on its way to this PC, once. */
export const GettingTheEngine: Story = { args: { chat: { link: { state: "getting", step: "download", share: 0.42 } } } };
/** Its size is not known yet. */
export const GettingNoSize: Story = { args: { chat: { link: { state: "getting", step: "download", share: null } } } };
export const CheckingTheEngine: Story = { args: { chat: { link: { state: "getting", step: "check", share: null } } } };
export const CouldNotGetIt: Story = { args: { chat: { link: { state: "getFailed", reason: "The download stopped at 42 %: no connection to the internet" } } } };
export const EngineMissing: Story = { args: { chat: { link: { state: "missing", path: "C:/Users/me/AppData/Roaming/dummyPlane/engine/engine.exe" } } } };
export const OutOfReach: Story = { args: { chat: { link: { state: "error", message: "The engine did not answer within 30 s" } } } };
/** The engine starts, nothing said yet: the field is there. */
export const Starting: Story = { args: { chat: { rows: [], link: { state: "connecting" } } } };
const WAITING = ask("w1", "The redirect after sign-in loops back to /login. Find why and fix it.", { pending: true, waits: true });
/** Sent while it starts: it waits in the conversation, and more can be written. */
export const StartingWritten: Story = { args: { chat: { rows: [WAITING], link: { state: "connecting" }, draft: "And add a test for" } } };
/** It did not start: why, and all that was written kept. */
export const StartFailed: Story = { args: { chat: { rows: [WAITING], link: { state: "error", message: "The engine did not answer in time" }, draft: "And add a test for" } } };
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

const openModes: Story["play"] = async ({ canvasElement }) => {
  canvasElement.querySelector<HTMLElement>("[data-chat-mode]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await new Promise((done) => setTimeout(done, 300));
};
/** How far it goes without asking: a new chat starts in Auto, which says what it still asks for and what it does not see. */
export const Modes: Story = { args: { chat: { rows: FINISHED } }, play: openModes };
/** At work, a looser mode waits for its next turn; a stricter one counts at once. */
export const ModesAtWork: Story = { args: { chat: { rows: WORKING, phase: "running", mode: "edits", threadMode: "edits" } }, play: openModes };
/** Picked while it works: the mode in force, then the one that comes. */
export const ModeThatComes: Story = { args: { chat: { rows: WORKING, phase: "running", mode: "asks", threadMode: "asks", nextMode: "auto" } } };
