import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { inPane } from "@sb/fixtures/settings";
import type { ChatPull } from "@/engine/code/pulls";
import type { PullRequestCheck } from "@/engine/ported/pullRequestChecks";
import { PullsView } from "./PullsView";
import type { PickedPull, PullsShown } from "./shown";

const url = (number: number) => `https://github.com/example/example-project/pull/${number}`;
const line = (number: number, title: string, more: Partial<ChatPull> = {}): ChatPull => ({
  ref: { projectId: "p", repository: "example/example-project", number },
  url: url(number),
  title,
  state: "open",
  checks: null,
  branch: { head: `work-${number}`, base: "main" },
  depth: 0,
  stack: null,
  ...more,
});
const check = (name: string, status: PullRequestCheck["status"], more: Partial<PullRequestCheck> = {}): PullRequestCheck => ({ name, status, description: null, url: `https://ci.example.com/${encodeURIComponent(name)}`, ...more });

const LOGIN = line(42, "Keep the sign-in redirect on this site", { branch: { head: "fix/sign-in-redirect", base: "main" }, checks: "failing" });
const CHECKS = [
  check("unit tests", "success"),
  check("lint", "success"),
  check("end to end (windows)", "failure"),
  check("end to end (linux)", "pending"),
  check("preview deploy", "action-required"),
  check("release notes", "skipped"),
  check("type check", "success"),
];
const picked = (pull: ChatPull, more: Partial<PickedPull> = {}): PickedPull => ({
  url: pull.url,
  number: pull.ref.number,
  title: pull.title,
  state: pull.state,
  branch: pull.branch,
  checks: CHECKS,
  line: pull.checks,
  approvals: 0,
  ...more,
});
const one = (pull: ChatPull, more: Partial<PickedPull> = {}): PullsShown => ({ state: "ready", list: [pull], picked: picked(pull, more) });
const STACK = [
  line(41, "Add a session expiry", { stack: { kind: "derived", size: 3 }, state: "merged", branch: { head: "session-expiry", base: "main" } }),
  line(42, "Keep the sign-in redirect on this site", { depth: 1, branch: { head: "fix/sign-in-redirect", base: "session-expiry" } }),
  line(43, "Tell the person why they were sent home, with a longer title than the row can hold", { depth: 2, state: "draft", branch: { head: "say-why", base: "fix/sign-in-redirect" } }),
];
const ACTIONS = { pick: fn(), retry: fn(), open: fn() };

/** A chat's pull requests beside it, read only. */
const meta = {
  title: "Chat/Pull requests",
  component: PullsView,
  args: { shown: one(LOGIN, { approvals: 1 }), actions: ACTIONS },
  decorators: [
    (Story) => (
      <div className="@container/beside flex h-full flex-col">
        <Story />
      </div>
    ),
    inPane(640, 640),
  ],
} satisfies Meta<typeof PullsView>;

export default meta;
type Story = StoryObj<typeof meta>;

const shown = (value: PullsShown): Story => ({ args: { shown: value } });

export const FailingCheck: Story = {};
export const Stack: Story = shown({ state: "ready", list: STACK, picked: picked(STACK[1]) });
export const Merged: Story = shown(one(line(41, "Add a session expiry", { state: "merged" }), { checks: [check("unit tests", "success"), check("lint", "success")] }));
export const ReadingIt: Story = shown(one(line(44, "Rename the settings page", { state: null, title: null, branch: null }), { checks: null, line: null }));
export const Failed: Story = shown(one(LOGIN, { checks: null, line: "failing", problem: { message: "GitHub answered 403: rate limit exceeded" } }));
export const None: Story = shown({ state: "none", list: [], picked: null });
export const NotConnected: Story = shown({ state: "unknown", list: [], picked: null });
