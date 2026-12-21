import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent } from "storybook/test";
import { changesOf } from "@/engine/code/changes";
import { commentOnDiff } from "@/engine/code/comments";
import { parseDiff } from "@/review/review";
import { ChangesView } from "./ChangesView";
import type { ChangesShown } from "./shown";
import { filesOf, groupsOf } from "./view";

const LOGIN = `diff --git a/src/auth/redirect.ts b/src/auth/redirect.ts
index 1111111..2222222 100644
--- a/src/auth/redirect.ts
+++ b/src/auth/redirect.ts
@@ -1,9 +1,14 @@
 import { session } from "./session";
 
-export function redirectAfterLogin(next: string) {
-  window.location.assign(next);
+const HOME = "/home";
+
+/** Only a path of this site: an address from the link could lead anywhere. */
+export function redirectAfterLogin(next: string | null) {
+  const local = next?.startsWith("/") && !next.startsWith("//");
+  window.location.assign(local ? next : HOME);
 }
 
 export function isSignedIn() {
-  return session.token !== null;
+  return session.token !== null && session.expiresAt > Date.now();
 }
`;
const TEST = `diff --git a/src/auth/redirect.test.ts b/src/auth/redirect.test.ts
new file mode 100644
--- /dev/null
+++ b/src/auth/redirect.test.ts
@@ -0,0 +1,6 @@
+import { expect, it } from "vitest";
+import { redirectAfterLogin } from "./redirect";
+
+it("keeps the person on this site", () => {
+  expect(() => redirectAfterLogin("//example.com")).not.toThrow();
+});
`;
const LOGO = `diff --git a/static/sign-in.png b/static/sign-in.png
index 1111111..2222222 100644
Binary files a/static/sign-in.png and b/static/sign-in.png differ
`;

const changes = changesOf({ diff: LOGIN + TEST + LOGO });
const groups = groupsOf(changes);
const first = filesOf(groups).find((file) => file.path === "src/auth/redirect.ts")!;
const { lines } = parseDiff(first.patch);
const comment = (id: string, from: number, note: string) => ({ fileId: first.id, scope: "all:spaces", comment: commentOnDiff({ id, path: first.fullPath, lines, from, to: from, note })! });

const SHOWN: ChangesShown = {
  name: "Quill",
  turns: [4, 2, 1],
  turn: null,
  hideSpaces: false,
  state: "ready",
  groups,
  truncated: false,
  spacesOnly: false,
  scope: "all:spaces",
  comments: [],
  gone: new Set(),
  sending: false,
  notSent: false,
};
const ACTIONS = { pickTurn: fn(), setHideSpaces: fn(), refresh: fn(), setWriting: fn(), keep: fn(), remove: fn(), send: fn() };

/** The changes beside a chat: all of it or one turn's, with comments to send back. */
const meta = {
  title: "Chat/Changes",
  component: ChangesView,
  args: { shown: SHOWN, actions: ACTIONS },
  decorators: [
    (Story, { parameters }) => (
      <section className="dp-glass-strong @container/beside flex min-w-0 flex-col overflow-hidden rounded-xl text-dp-text" style={{ height: 640, width: parameters.width ?? 780 }}>
        <Story />
      </section>
    ),
  ],
} satisfies Meta<typeof ChangesView>;

export default meta;
type Story = StoryObj<typeof meta>;

const shown = (extra: Partial<ChangesShown>): Story => ({ args: { shown: { ...SHOWN, ...extra } } });
const found = async (selector: string) => {
  for (let i = 0; i < 60; i++) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element) return element;
    await new Promise((done) => setTimeout(done, 50));
  }
  return null;
};

export const AllChanges: Story = {};

/** As a line of the conversation opens it. */
export const OneTurn: Story = shown({ turn: 4, scope: "4:spaces" });

/** More than three turns are a menu. */
export const ManyTurns: Story = shown({ turns: [9, 7, 6, 4, 2, 1], turn: 7 });

export const CommentBeingWritten: Story = {
  play: async () => {
    const cell = await found('[data-diff-of] [role="row"]:nth-of-type(8) [data-diff-cell]');
    if (cell) await userEvent.click(cell);
    const field = await found("[data-diff-of] input");
    if (field) await userEvent.type(field, "Also refuse a backslash after the slash");
  },
};

export const CommentsReadyToSend: Story = shown({
  comments: [comment("c1", 6, "Say in the comment why a double slash is refused"), comment("c2", 8, "Should HOME come from the router?")],
});

export const CommentsOpen: Story = {
  ...CommentsReadyToSend,
  play: async () => {
    const toggle = await found("[data-comments] button[aria-expanded]");
    if (toggle) await userEvent.click(toggle);
  },
};

export const NotSent: Story = shown({ comments: [comment("c1", 6, "Say why a double slash is refused")], notSent: true });

export const Truncated: Story = shown({ truncated: true });

/** Under 640 px the files are a menu over the diff. */
export const Narrow: Story = { ...shown({ comments: [comment("c1", 6, "Say why a double slash is refused")] }), parameters: { width: 460 } };

export const Reading: Story = shown({ state: "reading", groups: [] });
export const NoTurns: Story = shown({ state: "noTurns", groups: [], turns: [] });
export const NoChange: Story = shown({ groups: [], turns: [] });
export const SpacesOnly: Story = shown({ groups: [], hideSpaces: true, spacesOnly: true });
export const NotARepository: Story = shown({ state: "noRepo", groups: [], turns: [] });
export const Failed: Story = shown({ state: "failed", groups: [], problem: { message: "fatal: bad object 3f9a1c2" } });
