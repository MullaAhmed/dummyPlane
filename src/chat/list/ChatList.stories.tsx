import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, waitFor } from "storybook/test";
import { archiveShown, canvasGroupsShown, foundShown, listActions, listShown } from "@sb/fixtures/chatList";
import { chatSections } from "./listView";
import { ChatList } from "./ChatList";

const meta = {
  title: "Chat/List",
  component: ChatList,
  args: { shown: listShown(), actions: listActions },
  render: (args) => (
    <div className="h-[820px] w-84">
      <ChatList {...args} />
    </div>
  ),
} satisfies Meta<typeof ChatList>;

export default meta;
type Story = StoryObj<typeof meta>;

const find = (selector: string) =>
  waitFor(() => {
    const found = document.querySelector<HTMLElement>(selector);
    if (!found) throw new Error(`no ${selector} yet`);
    return found;
  });

/** Pinned, what needs you, the active ones with a group in its frame, snoozed, settled. */
export const EverySection: Story = {};

/** A canvas group in the list: its chats together, a sub-agent under its parent; their menu offers no group. */
export const CanvasGroups: Story = { args: { shown: canvasGroupsShown() } };

/** A row's button shows while the row is pointed at or holds the keyboard: reached as the keyboard does. */
const pressOn = async (id: string, name: string) => {
  (await find(`[data-chat-row="${id}"] [data-chat-open]`)).focus();
  await userEvent.click(await find(`[data-chat-row="${id}"] [aria-label^="${name}"]`));
};

/** The pointer on a row: Snooze and Settle in place of its time, and its menu. */
export const RowPointedAt: Story = { play: async () => (await find('[data-chat-row="t7"] [data-chat-open]')).focus() };

/** A chat's menu. */
export const RowMenu: Story = { play: async () => pressOn("t7", "Menu of") };

/** When a snoozed chat comes back. */
export const Snooze: Story = { play: async () => pressOn("t7", "Snooze") };

/** Four chats picked with Ctrl: the bar at the foot changes them together. */
export const Picked: Story = {
  play: async () => {
    const user = userEvent.setup();
    await user.keyboard("{Control>}");
    for (const id of ["t1", "t7", "t8"]) await user.click(await find(`[data-chat-row="${id}"] [data-chat-open]`));
    await user.keyboard("{/Control}");
  },
};

/** A search: titles first, then what was said in the messages. */
export const Found: Story = { args: { shown: foundShown() } };

/** Nothing found. */
export const NothingFound: Story = { args: { shown: listShown({ query: "zebra", found: { chats: [], messages: [], state: "done" } }) } };

/** The archive, in the list's place. */
export const Archive: Story = { args: { shown: archiveShown() } };

/** Before the first chat. */
export const None: Story = { args: { shown: listShown({ list: chatSections([], { now: new Date().toISOString() }) }) } };

/** Before a chat goes for good: its card goes with it, and it is said. */
export const DeleteAsked: Story = {
  play: async () => {
    await pressOn("t7", "Menu of");
    await userEvent.click(await find('[data-slot="dropdown-menu-item"][data-variant="destructive"]'));
  },
};
/** A row's menu with its Tags submenu open, drawn whole beside it. */
export const RowSubmenu: Story = {
  play: async () => {
    await pressOn("t7", "Menu of");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}");
  },
};
