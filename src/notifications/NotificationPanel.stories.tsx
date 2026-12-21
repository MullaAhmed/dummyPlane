import type { Meta, StoryObj } from "@storybook/react-vite";
import { toast } from "sonner";
import { exampleNotifications, exampleProjects, EXAMPLE_AGENTS, EXAMPLE_WORKSPACES, LONG_TEXT, PROJECT_ID, seedNotifications, WORKSPACE_ID, withFixtures, type Fixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { agentChanged, resetTellings, undoChange } from "@/agents/agentChanges";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { NotificationsButton } from "./NotificationPanel";
import { notificationPanelStore } from "./panelStore";
import { connectNotifications, notificationsStore, type NotificationEntry } from "./store";
import type { NotificationFilter } from "./view";

const open = (filter: NotificationFilter = "all") => notificationPanelStore.setState({ open: true, filter });

/** Sif's and Loki's waits are the Decider's: live rows, kept in no history. */
const decider = () => {
  const now = Date.now();
  agentActivityStore.setState((s) => ({
    activities: {
      ...s.activities,
      "t-storm": { activity: "waiting", since: now - 60_000, message: "Re-index the whole repo, or only src/?" },
    },
  }));
  deciderWaitsStore.setState({ autonomous: { "t-storm": true } });
};

/** The world with this history, the panel open on `filter`. */
const history = (notifications: NotificationEntry[], filter: NotificationFilter = "all", more: Fixtures = {}) =>
  withFixtures({
    agents: EXAMPLE_AGENTS,
    projects: exampleProjects(),
    notifications,
    ...more,
    apply: async () => {
      open(filter);
      await more.apply?.();
    },
  });

const plane = (nodeId: string | null, projectId: string | null = PROJECT_ID, workspaceId: string | null = WORKSPACE_ID) => ({
  projectId,
  workspaceId,
  nodeId,
  projectName: projectId === PROJECT_ID ? "example-project" : projectId ? "dummyPlane" : null,
  workspaceName: workspaceId ? "Workspace 1" : null,
});

const entry = (id: string, minutes: number, patch: Partial<NotificationEntry>): NotificationEntry => ({
  id,
  at: Date.now() - minutes * 60_000,
  type: "finished",
  kind: "success",
  title: "Hulk · Done",
  read: false,
  plane: plane("t-hulk"),
  ...patch,
});

/** The changes of agents, each with its Undo, as their tools record them; `then` runs on their keys, oldest first. */
const changes = (then?: (keys: string[]) => Promise<void>) => async () => {
  // As at boot: what a change records reaches the panel.
  connectNotifications();
  resetTellings();
  seedNotifications([]);
  const change = (agentId: string, who: string, what: string, did: string, undo?: Parameters<typeof agentChanged>[0]["undo"]) =>
    agentChanged({ agentId, workspaceId: WORKSPACE_ID, text: { who, what, did }, undo });
  change("t-hulk", "Hulk", "Sign-in rework", "moved to Done", () => ({ done: true }));
  change("t-wanda", "Wanda", "Docs check", "added to the board", () => ({ done: false, why: "Edited since: kept" }));
  change("t-loki", "Loki", "Sign-in flow", "drawn", () => ({ done: true }));
  change("t-storm", "Storm", "Lint rules", "note written");
  toast.dismiss();
  if (then) {
    await then(notificationsStore.getState().entries.flatMap((e) => (e.key ? [e.key] : [])).reverse());
    toast.dismiss();
  }
};

const meta = {
  title: "Notifications/NotificationPanel",
  component: NotificationsButton,
  // The bell stands in the right rail: the panel opens to its left.
  render: () => (
    <div className="flex h-[640px] justify-end">
      <NotificationsButton />
    </div>
  ),
  parameters: { docs: { story: { height: "640px", autoplay: true } }, ...history(exampleNotifications()) },
} satisfies Meta<typeof NotificationsButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What needs the person (a question, a failure), what finished (a done, a board), then what was read. */
export const Default: Story = {};

/** A wait the Decider holds: live, with its question, asking nothing of the person. */
export const WithTheDecider: Story = { parameters: history(exampleNotifications(), "all", { apply: decider }) };

/** Closed: the bell with the pip of the unread ones. */
export const Bell: Story = { parameters: withFixtures({ notifications: exampleNotifications(), apply: () => notificationPanelStore.setState({ open: false }) }) };

/** Nothing unread: no pip. */
export const BellRead: Story = {
  parameters: withFixtures({ notifications: exampleNotifications().map((n) => ({ ...n, read: true })), apply: () => notificationPanelStore.setState({ open: false }) }),
};

/** More than 99 unread: "99+". */
export const BellMany: Story = {
  parameters: withFixtures({
    notifications: Array.from({ length: 120 }, (_, i) => entry(`m${i}`, i, { plane: plane(`t-${i}`) })),
    apply: () => notificationPanelStore.setState({ open: false }),
  }),
};

/** Nothing yet. */
export const Empty: Story = { parameters: history([]) };

/** All read: everything under Earlier, "Mark all read" greyed. */
export const AllRead: Story = { parameters: history(exampleNotifications().map((n) => ({ ...n, read: true }))) };

/** Each kind of news and its mark: success, error, warning, info, ready, question, board. */
export const EveryKind: Story = {
  parameters: history([
    entry("k1", 1, { type: "question", kind: "info", title: "Thor · Waiting", description: "Run the migration on the staging database?", plane: plane("t-thor") }),
    entry("k2", 2, { kind: "success", title: "Wanda · Done", description: "4 links fixed", plane: plane("t-wanda") }),
    entry("k3", 3, { kind: "error", title: "Nehemia · Failed", description: "The sign-in page never loads", plane: plane("t-nehemia") }),
    entry("k4", 4, { kind: "warning", title: "Loki · Blocked", description: "Needs a login to the package registry", plane: plane("t-loki") }),
    entry("k5", 5, { kind: "info", title: "Preset proposed", description: "Reviewer: review it in Settings", plane: plane(null) }),
    entry("k6", 6, { kind: "plain", title: "Sif · Ready", plane: plane("t-sif") }),
    entry("k7", 7, { type: "board", title: "Board done", description: "All 6 cards finished", plane: plane("b-1") }),
  ]),
};

/** Only what needs the person: a question, a failure, a blocked report. */
export const QuestionsFilter: Story = {
  parameters: history([
    ...exampleNotifications().filter((n) => n.id === "n1" || n.id === "n3"),
    entry("b1", 8, { kind: "warning", title: "Loki · Blocked", description: "Needs a login to the package registry", plane: plane("t-loki") }),
  ]),
};
/** Only what finished and was not seen. */
export const FinishedFilter: Story = { parameters: history(exampleNotifications().filter((n) => n.id === "n2" || n.id === "n4")) };
/** A board done alone. */
export const BoardsFilter: Story = { parameters: history(exampleNotifications().filter((n) => n.type === "board")) };

/** The changes' view with none left: how it reads, and the way back. */
export const NoneInFilter: Story = { parameters: history(exampleNotifications(), "changes") };

/** Changes agents made: their mark, their Undo, or none for a plain notice. */
export const Changes: Story = { parameters: history([], "changes", { apply: changes() }) };

/** When there are only changes: it says where they are. */
export const OnlyChanges: Story = { parameters: history([], "all", { apply: changes() }) };

/** After Undo: "Undone", or why not. */
export const Undone: Story = {
  parameters: history([], "changes", {
    apply: changes(async (keys) => {
      await undoChange(keys[0]);
      await undoChange(keys[1]);
    }),
  }),
};

/** Two projects: a row of another project says which. */
export const TwoProjects: Story = {
  parameters: history([
    entry("p1", 1, { title: "Loki · Done", plane: plane("t-loki", "p-dummyplane", "w9") }),
    ...exampleNotifications().slice(0, 3),
    entry("p2", 40, { title: "Sif · Done", read: true, plane: plane("t-sif", "p-dummyplane", "w9") }),
    entry("p3", 50, { kind: "info", title: "Update ready", description: "Restart to install it", plane: plane(null, null, null) }),
  ]),
};

/** Two workspaces of one project: each row says which. */
export const TwoWorkspaces: Story = {
  parameters: history(
    [entry("w1", 1, { title: "Hulk · Done" }), entry("w2", 2, { title: "Loki · Done", plane: plane("t-loki", PROJECT_ID, "w2") })],
    "all",
    { workspaces: [...EXAMPLE_WORKSPACES, { ...EXAMPLE_WORKSPACES[0], id: "w2", name: "Release", position: 1 }] },
  ),
};

/** Long titles and descriptions: the title wraps, the description stops at two lines. */
export const LongText: Story = {
  parameters: history([
    entry("l1", 1, { title: `Nehemia · ${LONG_TEXT}`, description: `${LONG_TEXT}. ${LONG_TEXT}` }),
    entry("l2", 3000, { title: "Hulk · Done", description: "supercalifragilistic".repeat(12), read: true, plane: plane("t-thor") }),
  ]),
};

/** A long history: the list scrolls under the header. */
export const Many: Story = {
  parameters: history(Array.from({ length: 24 }, (_, i) => entry(`h${i}`, i * 7, { title: `${["Hulk", "Thor", "Wanda", "Storm"][i % 4]} · Done`, description: "Checks pass", read: i > 5, plane: plane(`t-${i}`) }))),
};

/** Opened by the bell itself. */
export const OpenedByPress: Story = {
  parameters: withFixtures({ projects: exampleProjects(), notifications: exampleNotifications(), apply: () => notificationPanelStore.setState({ open: false }) }),
  play: async () => press('button[aria-label^="Notifications"]'),
};
