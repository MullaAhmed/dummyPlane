import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, examplePresets, withFixtures } from "@sb/fixtures";
import { PROPOSAL_CREATE, PROPOSAL_UPDATE, inCard, seedProposals } from "@sb/fixtures/settings";
import { ProposalCard } from "./ProposalCard";
import type { PresetProposal } from "./proposals";

const meta = {
  title: "Presets/ProposalCard",
  component: ProposalCard,
  args: { proposal: PROPOSAL_UPDATE, focus: false, onFocused: () => {} },
  decorators: [inCard(720)],
  parameters: {
    docs: { story: { height: "760px" } },
    ...withFixtures({ presets: examplePresets(), apply: () => seedProposals() }),
  },
} satisfies Meta<typeof ProposalCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A change to a preset, field by field, with a looser permission said. */
export const Update: Story = {};

/** A new preset, with a server it carries, word for word. */
export const Create: Story = { args: { proposal: PROPOSAL_CREATE } };

/** The preset it changes was deleted since. */
export const PresetGone: Story = { args: { proposal: { ...PROPOSAL_UPDATE, presetId: "gone" } as PresetProposal } };

/** The proposal changes nothing any more. */
export const NothingLeft: Story = { args: { proposal: { ...PROPOSAL_UPDATE, change: {} } as PresetProposal } };

/** A long reason and long sources. */
export const LongText: Story = {
  args: {
    proposal: {
      ...PROPOSAL_UPDATE,
      reason: `${LONG_TEXT}. ${LONG_TEXT}.`,
      sources: [`https://example.com/docs/${"a-very-long-path/".repeat(8)}page`],
      change: { instructions: Array.from({ length: 14 }, (_, i) => `${i + 1}. ${LONG_TEXT}`).join("\n") },
    } as PresetProposal,
  },
};
