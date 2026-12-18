import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, withFixtures, type AgentSeed } from "@sb/fixtures";
import { updatesStore, type UpdatesState } from "@/app/updates";
import { UpdateChip, UpdateDialog } from "./UpdateDialog";

const NOTES = "## Features\n- **Outputs zoom** their own content, from 50% to 200%\n- A strip of finished agents can be dragged\n\n## Fixes\n- Toasts keep off the review window";

const update = (patch: Partial<UpdatesState>, agents: AgentSeed[] = EXAMPLE_AGENTS) =>
  withFixtures({
    agents,
    groups: EXAMPLE_GROUPS,
    apply: () => updatesStore.setState({ available: { version: "0.10.0", notes: NOTES }, dialogOpen: true, ...patch }),
  });

const meta = {
  title: "Shell/UpdateDialog",
  component: UpdateDialog,
  parameters: { docs: { story: { height: "560px" } }, ...update({}) },
} satisfies Meta<typeof UpdateDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An update found, agents running: it names what stops and resumes. */
export const Available: Story = {};
/** No agent running. */
export const NoAgentRunning: Story = { parameters: update({}, []) };
/** Downloading: the button carries the share, Later is off. */
export const Downloading: Story = { parameters: update({ progress: 0.42, step: { kind: "downloading", share: 0.42 } }) };
/** A download of unknown size: no figure. */
export const DownloadingUnknownSize: Story = { parameters: update({ progress: 0, step: { kind: "downloading", share: null } }) };
/** Installing. */
export const Installing: Story = { parameters: update({ progress: 1, step: { kind: "installing" } }) };
/** A release with no notes. */
export const NoNotes: Story = { parameters: update({ available: { version: "0.10.0", notes: "" } }) };
/** The title bar's chip (`UpdateChip`), which opens the dialog. */
export const Chip: Story = { render: () => <UpdateChip />, parameters: { docs: { story: { height: "100px" } }, ...update({ dialogOpen: false }) } };
