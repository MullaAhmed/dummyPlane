import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { fails, withFixtures } from "@sb/fixtures";
import { LIBRARY_ITEMS, libraryIpc, libraryWorld, REFUSED, SHARE_PREVIEW } from "@sb/fixtures/library";
import { inPane } from "@sb/fixtures/settings";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { HOOK, LEFT, MANY, NOTES, REVIEW, SERVER, setupIpc, TEXTS, waitingOf } from "@sb/fixtures/setup";
import { approve, startWithout, takeBack } from "./approve";
import LibrarySection from "./LibrarySection";
import { SetupActs } from "./setup/acts";
import type { LibraryItem, SetupWaiting } from "./types";

/** Library › Shared: what the project shares, and sharing, taking out and exporting it. */
const meta = {
  title: "Library/LibrarySection",
  component: LibrarySection,
  decorators: [inPane(760)],
  render: () => (
    <SetupActs value={{ approve, startWithout, takeBack }}>
      <LibrarySection />
      <ConfirmDialog />
    </SetupActs>
  ),
  parameters: { docs: { story: { height: "800px", autoplay: true } }, ...withFixtures(libraryWorld()) },
} satisfies Meta<typeof LibrarySection>;

export default meta;
type Story = StoryObj<typeof meta>;

const found = async (selector: string) => {
  for (let i = 0; i < 60; i++) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element) return element;
    await new Promise((done) => setTimeout(done, 50));
  }
  return null;
};

/** Presses what each selector names, once it is drawn: in the page, or in a menu or dialog over it. */
const press =
  (...selectors: string[]): Story["play"] =>
  async () => {
    for (const selector of selectors) {
      const element = await found(selector);
      if (element) await userEvent.click(element);
    }
  };

const row = (id: string) => `[data-library-row="shared:${id}"]`;
const SHARE_DEFAULT = ["[data-library-share]", '[data-share-kind="preset"]', '[data-share-mine="own:preset:a1"]'];

/** The list, each standing on its row; the first item, a plugin at another version here. */
export const Default: Story = {};

/** A preset with nothing missing: what it names, what it would read, its instructions. */
export const Preset: Story = { play: press(row("preset:design-reviewer")) };

/** Something is missing: a skill, a value, a plugin; a subagent nobody can check. */
export const Incomplete: Story = { play: press(row("preset:release-helper")) };

/** Made with a newer dummyPlane: it cannot be checked. */
export const Held: Story = { play: press(row("preset:old-checker")) };

/** A fleet type with the preset its roles run on. */
export const FleetType: Story = { play: press(row("fleet:design-audit")) };

/** A skill's text, and where its folder is. */
export const Skill: Story = { play: press(row("skill:release-notes")) };

/** One's own to share: the presets, what differs from its shared copy said. */
export const ShareMenu: Story = {
  play: async (context) => {
    await press("[data-library-share]", '[data-share-kind="preset"]')!(context);
    // On an item of it, so the submenu stays open.
    const item = await found("[data-share-mine]");
    if (item) await userEvent.hover(item);
  },
};

/** What would be written: a value left out, a path to check, what each person needs. */
export const Share: Story = { play: press(...SHARE_DEFAULT) };

/** Rust refuses: a key in a server's arguments, a folder of this PC. No Share button. */
export const ShareRefused: Story = { parameters: withFixtures(libraryWorld(libraryIpc({ share: REFUSED }))), play: press(...SHARE_DEFAULT) };

/** The shared file changed since it was shown. */
export const ShareConflict: Story = {
  parameters: withFixtures(libraryWorld({ ...libraryIpc({ share: SHARE_PREVIEW }), library_share: { status: "conflict", item: null } })),
  play: press(...SHARE_DEFAULT, "[data-confirm-share]"),
};

/** Taking one out names the file that goes. */
export const TakeOut: Story = { play: press(row("preset:design-reviewer"), "[data-take-out]") };

/** Export: nothing ticked yet. */
export const Export: Story = { play: press("[data-library-export]") };

/** Export: a fleet type ticked, what goes along with it and its size. */
export const ExportTicked: Story = { play: press("[data-library-export]", '[data-tick="shared:fleet:design-audit"]') };

/** Nothing shared yet. */
export const Empty: Story = { parameters: withFixtures(libraryWorld(libraryIpc({ items: [] }))) };

/** The files still being read. */
export const Loading: Story = { parameters: withFixtures(libraryWorld({ ...libraryIpc(), library_list: () => new Promise(() => {}) })) };

/** They could not be read. */
export const ReadError: Story = { parameters: withFixtures(libraryWorld({ ...libraryIpc(), library_list: fails("io", "The project's folder could not be read.") })) };

/** No project open: Settings from Home. */
export const NoProject: Story = { parameters: withFixtures({ ipc: libraryIpc() }) };

/** The narrowest it is drawn: a 600 px window. */
export const Narrow: Story = { decorators: [inPane(560, 440)], play: press(row("preset:release-helper")) };

/** What waits for you stands first: this project's setup, not approved. */
export const Waiting: Story = { parameters: withFixtures(libraryWorld({ ...libraryIpc(), ...setupIpc(waitingOf([HOOK, SERVER, REVIEW, NOTES, LEFT])) })) };

/** Much waits: the page that lists it all, opened. */
export const WaitingMany: Story = { parameters: withFixtures(libraryWorld({ ...libraryIpc(), ...setupIpc(waitingOf([...MANY, LEFT])) })), play: press("[data-waiting-row]") };

/** A shared skill that changed: what it was, what it is, then Approve. */
export const ItemWaiting: Story = {
  parameters: withFixtures(
    libraryWorld({
      ...libraryIpc({ items: LIBRARY_ITEMS.map((item) => (item.id === "shared:skill:release-notes" ? ({ ...item, approval: "changed" } as LibraryItem) : item)) }),
      library_texts: TEXTS.map((text) => ({ ...text, path: text.path.replace(".claude/skills/review-a-change", ".dummyplane/skills/release-notes") })),
    }),
  ),
  play: press(row("skill:release-notes")),
};

const TREE = "D:/Projects/example-project.worktrees/fix-login";
const inFolders = (there: SetupWaiting) =>
  withFixtures(
    libraryWorld({
      ...libraryIpc(),
      ...setupIpc(waitingOf([HOOK])),
      library_waiting: ({ folder }: { folder?: unknown }) => (folder ? there : waitingOf([HOOK])),
      library_waiting_folders: [
        { folder: "D:/Projects/example-project", own: true, waits: 1, declined: 0, agents: [] },
        { folder: TREE, own: false, waits: 3, declined: 1, agents: [{ node: "a", name: "Quill" }, { node: "b", name: "Robin" }] },
        { folder: "D:/Projects/example-project.worktrees/a-folder-with-quite-a-long-name", own: false, waits: 1, declined: 1, agents: [] },
      ],
      library_approved: 7,
    }),
  );

/** Something waits in a worktree too: a row of its own, with who works there. */
export const OtherFolder: Story = { parameters: inFolders(waitingOf([HOOK, REVIEW, LEFT])), play: press(`[data-waiting-folder="${TREE}"]`) };
/** Come from an agent's line, when nothing waits there any more. */
export const NothingWaitsThere: Story = { parameters: inFolders(waitingOf([])), play: press(`[data-waiting-folder="${TREE}"]`) };
/** Taking back what was approved. */
export const TakeBack: Story = { parameters: inFolders(waitingOf([HOOK])), play: press("[data-take-back]") };

const COPY = {
  presets: [
    {
      key: "design-reviewer",
      content: {
        id: "shared:preset:design-reviewer", name: "Design reviewer", agent: "claude", model: "claude-opus-5-6", effort: "high", permission: "work",
        skills: ["ux-audit", "release-notes"], plugins: ["design-kit@example-plugins"], mcpServers: ["search", "claude-in-chrome"], subagents: [],
        carriedMcpServers: [{ name: "example-docs", command: "npx", args: ["-y", "@example/docs-mcp@2.4.0", "--root", "./docs"], env: { DOCS_TOKEN: "", MODE: "read" } }],
        instructions: "Review the change against the design rules.\nName each finding with its file and what to do instead.",
      },
      missingValues: [{ server: "example-docs", name: "DOCS_TOKEN" }],
    },
  ],
  fleet: null,
};
/** "Add to mine": all it gives, before it is saved. */
export const AddToMine: Story = { parameters: withFixtures(libraryWorld({ ...libraryIpc(), ...setupIpc(waitingOf([])), library_copy: COPY })), play: press(row("preset:design-reviewer"), "[data-add-to-mine]") };

const arriving = (kind: string, key: string, name: string, over: object = {}) => ({ kind, key, name, description: "", files: [], held: null, there: "nothing", ...over });
/** "Import from a file": what the file holds, and why some of it stays out. */
export const Import: Story = {
  parameters: withFixtures(
    libraryWorld({
      ...libraryIpc(),
      ...setupIpc(waitingOf([])),
      "plugin:dialog|open": "D:/Downloads/team-library.json",
      library_import_look: {
        digest: "d",
        items: [
          arriving("preset", "api-reviewer", "API reviewer", { description: "Reads a change to the API and names what breaks" }),
          arriving("skill", "migrate", "migrate", { description: "Use when a table changes" }),
          arriving("skill", "release-notes", "release-notes", { there: "same" }),
          arriving("preset", "design-reviewer", "Design reviewer", { there: "other" }),
          arriving("skill", "odd", "odd", { held: { why: "tooBig", subject: "model.bin" } }),
        ],
      },
    }),
  ),
  play: press("[data-library-import]"),
};
