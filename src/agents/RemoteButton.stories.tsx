import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { press } from "@sb/fixtures/agentsArea";
import { RemoteButton } from "./RemoteButton";
import { remoteStore, type RemoteLink } from "./remoteControl";

const LINK = "https://claude.ai/code/session_example";
const link = (value: RemoteLink) => withFixtures({ apply: () => remoteStore.getState().set("t-hulk", value) });
const open = async () => press('[data-remote][aria-haspopup="menu"]');

const meta = {
  title: "Agents/RemoteButton",
  component: RemoteButton,
  args: { nodeId: "t-hulk", wanted: false, running: true },
  render: (args) => (
    <div className="flex h-[200px] justify-end pr-[40%]">
      <RemoteButton {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "200px", autoplay: true } } },
} satisfies Meta<typeof RemoteButton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Off. */
export const Off: Story = {};
/** Asked for, the session running: it is being turned on. */
export const Wanted: Story = { args: { wanted: true } };
/** Asked for, the session stopped: at its next start. */
export const WantedAtNextStart: Story = { args: { wanted: true, running: false } };
/** At the end of the turn. */
export const Pending: Story = { args: { wanted: true }, parameters: link({ state: "pending" }) };
/** Connecting: a dimmer icon. */
export const Connecting: Story = { args: { wanted: true }, parameters: link({ state: "connecting" }) };
/** On: the accent. */
export const On: Story = { args: { wanted: true }, parameters: link({ state: "on", url: LINK }) };
/** It failed: the danger ink, the reason in its hint. */
export const Failed: Story = { args: { wanted: true }, parameters: link({ state: "error", error: "Remote Control requires a claude.ai subscription." }) };

/** The menu when off. */
export const MenuOff: Story = { play: open };
/** The menu when on: turn off, copy the link, open it. */
export const MenuOn: Story = { args: { wanted: true }, parameters: link({ state: "on", url: LINK }), play: open };
/** The menu after a failure: turn off stays beside retry. */
export const MenuFailed: Story = { args: { wanted: true }, parameters: link({ state: "error", error: "The session did not confirm it." }), play: open };
