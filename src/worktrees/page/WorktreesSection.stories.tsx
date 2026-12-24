import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane } from "@sb/fixtures/settings";
import type { Offer, Offers, Reason } from "../ipc";
import { removalStore } from "./removal";
import { CHATS_UNREAD } from "./view";
import WorktreesSection from "./WorktreesSection";

const GB = 1024 ** 3;
const ROOT = "D:/Projects/example-project.worktrees";
const offer = (name: string, branch: string | null, reasons: Reason[] = [], more: Partial<Offer> = {}): Offer => ({
  name,
  path: `${ROOT}/${name}`,
  branch,
  head: "4f1c2a9",
  committed: true,
  rebuildable: ["node_modules/", "src-tauri/target/"],
  rebuildableCount: 2,
  ignored: [],
  ignoredCount: 0,
  ignoredCut: false,
  keptCommits: 0,
  reasons,
  ...more,
});
const OFFERS: Offers = {
  main: "main",
  keptFolder: "D:/Projects/example-project.worktrees/.kept",
  worktrees: [
    offer("glass-controls", "feat/glass-controls"),
    offer("sticky-head", "fix/sticky-head", [], {
      ignored: [
        { path: ".env", bytes: 412, atLeast: false, copy: false },
        { path: "notes/", bytes: 18_400, atLeast: false, copy: false },
        { path: ".env.test", bytes: 96, atLeast: false, copy: true },
      ],
      ignoredCount: 3,
    }),
    offer("try-colours", "try/colours", [], { committed: false, rebuildable: [], rebuildableCount: 0 }),
    offer("floating-bars", "feat/floating-bars", [{ kind: "unsaved", files: ["src/shell/bar.tsx", "src/shell/bar.test.tsx", "vite.bars.config.mjs"], count: 3 }]),
    offer("sign-in", "feat/sign-in", [{ kind: "inUse", by: ["Quill", "Storm"] }, { kind: "unsaved", files: ["src/auth/guard.ts"], count: 1 }, { kind: "notInMain", commits: 4 }]),
    offer("storybook", "feat/storybook", [{ kind: "notInMain", commits: 1 }]),
    offer("bisect", null, [{ kind: "detached" }], { rebuildable: [], rebuildableCount: 0 }),
  ],
};
const ipc = (offers: unknown = OFFERS) => ({
  worktrees_offers: offers as object,
  worktrees_project_file: { setup: ["pnpm install --frozen-lockfile", "cargo fetch"], baseBranch: "main" },
  worktrees_setup_commands: [
    { command: "pnpm install --frozen-lockfile", approved: true },
    { command: "cargo fetch --manifest-path src-tauri/Cargo.toml", approved: false },
  ],
  worktrees_branches: [
    { name: "main", isDefault: true },
    { name: "develop", isDefault: false },
  ],
  worktrees_rebuildable: ({ worktree }: Record<string, unknown>) => ({
    entries: [
      { path: "src-tauri/target/", bytes: 3.1 * GB, atLeast: false },
      { path: "node_modules/", bytes: 1.6 * GB, atLeast: false },
    ],
    count: 2,
    bytes: 4.7 * GB,
    atLeast: String(worktree).endsWith("sticky-head"),
  }),
});
const withOffers = (offers?: unknown, apply?: () => void) => withFixtures({ projects: exampleProjects(), ipc: ipc(offers), apply });

const meta = {
  title: "Worktrees/WorktreesSection",
  component: WorktreesSection,
  decorators: [inPane(760)],
  parameters: { docs: { story: { height: "800px" } }, ...withOffers() },
  beforeEach: () => () => removalStore.setState({ state: null }),
} satisfies Meta<typeof WorktreesSection>;

export default meta;
type Story = StoryObj<typeof meta>;

const find = async (selector: string) => {
  for (let i = 0; i < 60; i++) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found) return found;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`nothing at ${selector}`);
};
const press =
  (...selectors: string[]): Story["play"] =>
  async () => {
    for (const selector of selectors) await userEvent.click(await find(selector));
  };
const PICK_TWO = ['[aria-label="Pick glass-controls"]', '[aria-label="Pick sticky-head"]'];

/** Those that may go first, each kept one with every reason. */
export const Listed: Story = {};
/** One opened: what git does not have, kept aside, copies and what can be made again. */
export const Opened: Story = { play: press('[aria-label="What is in sticky-head"]') };
/** A kept one opened: its files not committed. */
export const KeptOpened: Story = { play: press('[aria-label="What is in floating-bars"]') };
export const Picked: Story = { play: press(...PICK_TWO) };
/** The question before anything is deleted. */
export const Asked: Story = { play: press(...PICK_TWO, "[data-picked-worktrees] button:last-child") };
export const Removing: Story = { parameters: withOffers(undefined, () => removalStore.setState({ state: { project: exampleProjects()[0]?.path ?? "", running: 2, ended: null } })) };
export const Removed: Story = {
  parameters: withOffers({ ...OFFERS, worktrees: OFFERS.worktrees.slice(2) }, () =>
    removalStore.setState({
      state: {
        project: exampleProjects()[0]?.path ?? "",
        running: 0,
        ended: {
          removal: {
            removed: ["sticky-head"],
            kept: [offer("glass-controls", "feat/glass-controls", [{ kind: "changed" }])],
            moved: [{ worktree: "sticky-head", folder: "D:\\Projects\\example-project.worktrees\\.kept\\sticky-head", files: [".env", "notes/"], count: 2 }],
            keptRefs: [],
          },
        },
      },
    }),
  ),
};
/** The engine not started: the chats are not read, so nothing can go. */
export const ChatsUnread: Story = {
  parameters: withOffers({ ...OFFERS, worktrees: OFFERS.worktrees.map((one) => ({ ...one, reasons: [...one.reasons, { kind: "unreadable", what: CHATS_UNREAD }] })) }),
};
export const None: Story = { parameters: withOffers({ ...OFFERS, worktrees: [] }) };
export const Failed: Story = { parameters: withOffers(fails("io", "git is not on this PC")) };
export const NewOnes: Story = { play: press('[data-section-tab="fresh"]') };
