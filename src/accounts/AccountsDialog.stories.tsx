import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent } from "storybook/test";
import { LONG_TEXT, withFixtures } from "@sb/fixtures";
import { found } from "@sb/fixtures/agentsArea";
import type { Profile } from "@/ipc/accounts";
import { AccountsDialog } from "./AccountsDialog";
import { accountsStore } from "./store";

const PROFILES: Profile[] = [
  { id: "a-work", name: "Work", configDir: "D:/Accounts/claude-work" },
  { id: "a-side", name: "Side project", configDir: "D:/Accounts/claude-side" },
];

const open = (profiles: Profile[] = [], active: string | null = null) =>
  withFixtures({
    ipc: { accounts_list: { profiles, active } },
    apply: () => accountsStore.setState({ open: true, profiles, active, loaded: true }),
  });

const meta = {
  title: "Accounts/AccountsDialog",
  component: AccountsDialog,
  render: () => (
    <div className="h-[640px]">
      <AccountsDialog />
    </div>
  ),
  parameters: { docs: { story: { height: "640px", autoplay: true } }, ...open(PROFILES) },
} satisfies Meta<typeof AccountsDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The default account in use, two profiles. */
export const Default: Story = {};

/** No profile yet. */
export const NoProfile: Story = { parameters: open() };

/** A profile in use: the default one offers "Use". */
export const ProfileActive: Story = { parameters: open(PROFILES, "a-work") };

/** A long name and folder: cut, the actions keep their room. */
export const LongText: Story = {
  parameters: open([{ id: "a-long", name: LONG_TEXT, configDir: `D:/Accounts/${"a-very-long-folder-name/".repeat(5)}claude` }], "a-long"),
};

/** Many profiles. */
export const Many: Story = {
  parameters: open(Array.from({ length: 6 }, (_, i) => ({ id: `a-${i}`, name: `Account ${i + 1}`, configDir: `D:/Accounts/claude-${i + 1}` }))),
};

/** Both fields filled: Add is on. */
export const Filled: Story = {
  play: async () => {
    await found('input[id$="-name"]');
    await userEvent.type(await found('input[id$="-name"]'), "Client work");
    await userEvent.type(await found('input[id$="-folder"]'), "D:/Accounts/claude-client");
  },
};

/** Closed: nothing on screen. */
export const Closed: Story = { parameters: withFixtures({ apply: () => accountsStore.setState({ open: false }) }) };
