import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { inPane } from "@sb/fixtures/settings";
import { menuFor } from "@/engine/manage/menu";
import { ChatList } from "./ChatList";
import { chatSections } from "./listView";
import type { ChatListShown } from "./shown";
import { asking, chat, minutesAgo, NOW } from "./testChats";

const CHATS = [
  chat("pay", { ...asking(), title: "Charge the card once" }),
  chat("login", { title: "Keep the sign-in redirect on this site", runCompletedAt: minutesAgo(5) }),
  chat("expiry", { title: "Add a session expiry", runCompletedAt: minutesAgo(40) }),
  chat("notes", { title: "Write the release notes", runCompletedAt: minutesAgo(90) }),
  chat("old", { title: "Rename the settings page", settled: true, settledAt: minutesAgo(600) }),
];
const of = (id: string) => CHATS.find((one) => one.id === id);
const SHOWN: ChatListShown = {
  list: chatSections(CHATS, { now: NOW }, { login: { nodeId: "n", name: "Quill", column: "In progress" } }),
  now: NOW,
  openId: "login",
  read: true,
  query: "",
  found: null,
  archive: null,
  tags: [],
  groups: [],
  chatOf: of,
  menuOf: (ids) => menuFor(ids.flatMap((id) => of(id) ?? []), { now: NOW, groupsOn: true }),
  cardsOf: (ids) => ids.length,
  pulls: {
    pay: { number: 45, state: "draft", others: 0 },
    login: { number: 42, state: "open", others: 2 },
    expiry: { number: 41, state: "merged", others: 0 },
    old: { number: 30, state: "closed", others: 0 },
  },
};

/** The chat list, its rows saying their pull requests. */
const meta = {
  title: "Chat/List rows",
  component: ChatList,
  args: { shown: SHOWN, actions: { open: fn(), change: fn(), newChat: fn(), newWorktreeChat: fn(), setQuery: fn(), showOlder: fn(), showArchive: fn() } },
  decorators: [
    (Story) => (
      <div className="flex h-full flex-col">
        <Story />
      </div>
    ),
    inPane(560, 300),
  ],
} satisfies Meta<typeof ChatList>;

export default meta;

export const WithPullRequests: StoryObj<typeof meta> = {};
