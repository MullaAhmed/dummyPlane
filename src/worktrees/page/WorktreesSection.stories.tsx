import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { inPane } from "@sb/fixtures/settings";
import { cleanupRulesStore, DEFAULT_RULES } from "../cleanup/rules";
import type { AgentsFolder, ScratchFolder } from "../agentsFolder";
import type { CleanupPlan, Offer, Offers, Reason, Space } from "../ipc";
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
const NOW = Math.floor(Date.now() / 1000);
const H = 3600;
const sized = (name: string, gb: number, build: number, branch: string | null = `feat/${name}`) => ({ name, path: `${ROOT}/${name}`, branch, size: { bytes: gb * GB, build: build * GB, keptBuild: 0, atLeast: false } });
const SPACE: Space = {
  worktrees: [
    sized("glass-controls", 6.1, 5.4),
    sized("sticky-head", 5.8, 5.1),
    sized("try-colours", 0.4, 0),
    sized("floating-bars", 5.2, 4.9),
    sized("sign-in", 6.4, 5.6),
    sized("storybook", 1.2, 0),
    sized("bisect", 0.3, 0, null),
  ],
  elsewhere: [
    { name: "x", path: "D:/Projects/example-project/.claude/worktrees/x", branch: "worktree-x", size: { bytes: 2.3 * GB, build: 1.9 * GB, keptBuild: 0, atLeast: false } },
    { name: "hotfix", path: "D:/scratch/hotfix", branch: "hotfix/login", size: { bytes: 0.74 * GB, build: 0, keptBuild: 0, atLeast: false } },
  ],
  total: { bytes: 25.4 * GB, build: 21 * GB, keptBuild: 0, atLeast: false },
  free: 104.6 * GB,
  capacity: 400 * GB,
  lowDrive: 20 * GB,
  firstSeen: NOW - 9 * 24 * H,
  lastRun: NOW - 14 * 60,
  lastWords: "1 removed · 2 build outputs · 16.3 GB freed · 6 kept",
  gone: [
    { at: NOW - 2 * H, trigger: "timer", project: "D:/Projects/example-project", name: "tab-menu", path: `${ROOT}/tab-menu`, branch: "fix/tab-plus-menu", head: "9e1a2b3", base: "main", what: "worktree", folders: [], bytes: 6 * GB },
    { at: NOW - 26 * H, trigger: "timer", project: "D:/Projects/example-project", name: "storybook", path: `${ROOT}/storybook`, branch: "feat/storybook", head: "4f1c2a9", base: null, what: "build", folders: ["src-tauri/target", "node_modules"], bytes: 4.8 * GB },
    { at: NOW - 3 * 24 * H, trigger: "lowDrive", project: "D:/Projects/example-project", name: "ram-gpu", path: `${ROOT}/ram-gpu`, branch: "fix/ram-gpu", head: "1b2c3d4", base: "main", what: "worktree", folders: [], bytes: 5.5 * GB },
  ],
};
const plan = (name: string, more: Partial<CleanupPlan>): CleanupPlan => ({
  name,
  path: `${ROOT}/${name}`,
  branch: `feat/${name}`,
  lastUsed: NOW - 4 * 24 * H,
  worktreeAt: null,
  buildAt: null,
  noBuild: false,
  holds: [],
  mergedInto: null,
  reasons: [],
  ...more,
});
const PLANS: CleanupPlan[] = [
  plan("glass-controls", { worktreeAt: NOW - 60 }),
  plan("sticky-head", { lastUsed: NOW - 24 * H, worktreeAt: NOW + 2 * 24 * H }),
  plan("try-colours", { lastUsed: NOW - 2 * H, worktreeAt: NOW + 70 * H, noBuild: true }),
  plan("floating-bars", { lastUsed: NOW - 9 * H, buildAt: NOW + 15 * H, reasons: [{ kind: "unsaved", files: [], count: 3 }] }),
  plan("sign-in", { lastUsed: NOW, reasons: [{ kind: "inUse", by: ["Quill"] }] }),
  plan("storybook", { lastUsed: NOW - 2 * 24 * H, noBuild: true, reasons: [{ kind: "notInMain", commits: 1 }] }),
  plan("bisect", { holds: [{ kind: "noTime" }] }),
];
const IN = "D:\\Projects\\example-project\\.dummyplane\\worktrees";
const FOLDER: AgentsFolder = { folder: IN, project: null, everywhere: null, default: IN, shared: IN };
const scratch = (name: string, mb: number, hours: number, more: Partial<ScratchFolder> = {}): ScratchFolder => ({ name, path: `${IN}\\.scratch\\${name}`, bytes: mb * 1024 ** 2, atLeast: false, changed: Date.now() - hours * H * 1000, heldBy: [], fresh: false, ...more });
const SCRATCH = [
  scratch("quill", 48, 0.02, { heldBy: ["Quill"] }),
  scratch("measure-start", 12, 0.05, { fresh: true }),
  scratch("wheel-pictures", 640, 26),
  scratch("storybook-build", 2355, 75, { atLeast: true }),
  scratch("login-fix", 0.4, 210),
];
const ipc = (offers: unknown = OFFERS, space: Space = SPACE) => ({
  worktrees_space: space as object,
  worktrees_plans: PLANS as object,
  worktrees_sweep: { ran: "cleaned", why: null, firstLook: false, plans: PLANS, gone: [], freed: 0, stopped: [] },
  worktrees_bring_back: `${ROOT}/tab-menu`,
  worktrees_names: (OFFERS as { worktrees: { name: string; path: string; branch: string | null }[] }).worktrees.map(({ name, path, branch }) => ({ name, path, branch })),
  worktrees_offers: offers as object,
  worktrees_folder: FOLDER,
  worktrees_scratch: SCRATCH,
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
const withOffers = (offers?: unknown, apply?: () => void, space?: Space) =>
  withFixtures({
    projects: exampleProjects(),
    ipc: ipc(offers, space),
    apply: () => {
      cleanupRulesStore.setState({ rules: DEFAULT_RULES, unread: null });
      apply?.();
    },
  });

const meta = {
  title: "Worktrees/WorktreesSection",
  component: WorktreesSection,
  decorators: [inPane(1480, 820)],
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
/** Named at once, while each is judged: on a busy PC that takes seconds. */
export const BeingChecked: Story = { parameters: withOffers(() => new Promise(() => {})) };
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
const withFolder = (more: object) => withFixtures({ projects: exampleProjects(), ipc: { ...ipc(), ...more } });
/** A folder chosen for this project. */
export const FolderChosen: Story = {
  parameters: withFolder({ worktrees_folder: { ...FOLDER, folder: "E:\\agents\\example-project-0a1b2c", project: "E:\\agents" } }),
  play: press('[data-section-tab="fresh"]'),
};
/** One that cannot be used, with why: the one in use stays. */
export const FolderRefused: Story = {
  parameters: withFolder({ "plugin:dialog|open": "D:\\", worktrees_folder_set: fails("io", "A whole drive cannot be the agents' folder. Choose a folder on it") }),
  play: press('[data-section-tab="fresh"]', "[data-agents-folder] [data-choose-folder]"),
};
/** The question before temporary files are deleted. */
export const ScratchAsked: Story = { play: press('[aria-label="Remove wheel-pictures"]') };
/** The drive under 20 GB: the warning with its one button. */
export const LowDrive: Story = { parameters: withOffers(undefined, undefined, { ...SPACE, free: 14.2 * GB }) };
/** The cleanup switched off: nothing goes by itself, Clean up now still works. */
export const CleanupOff: Story = { parameters: withOffers(undefined, () => cleanupRulesStore.setState({ rules: { ...DEFAULT_RULES, on: false }, unread: null })) };
/** No worktree, but what went lately. */
export const Empty: Story = {
  parameters: withOffers({ ...OFFERS, worktrees: [] }, undefined, { ...SPACE, worktrees: [], elsewhere: [], total: { bytes: 0, build: 0, keptBuild: 0, atLeast: false }, lastWords: "nothing to clean", gone: SPACE.gone.slice(0, 2) }),
};
