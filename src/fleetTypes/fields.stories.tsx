import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { inCard } from "@sb/fixtures/settings";
import { CommitField, Field, ListCard, type Committed } from "./fields";

const meta = {
  title: "Fleets/Fields",
  component: CommitField,
  args: { value: "Code review", onCommit: (() => {}) as (next: string) => Committed, label: "Name" },
  decorators: [inCard(560)],
} satisfies Meta<typeof CommitField>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A field saved when it is left. */
export const OneLine: Story = {};

/** A longer text. */
export const Multiline: Story = { args: { multiline: true, value: "Tries to break the change: edge cases, state and races, broken contracts." } };

/** A number, with its placeholder. */
export const Numeric: Story = { args: { numeric: true, value: "", placeholder: "No limit" } };

/** A refusal said under the field. */
export const Refused: Story = {
  args: { onCommit: () => "A type of that name is already here." },
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement).findByRole("textbox"), " two{Enter}");
  },
};

/** A field with its label and hint. */
export const LabelledField: Story = {
  render: () => (
    <Field label="Scratch folder" hint="Outside the repo, for what the agents build and throw away.">
      {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} defaultValue="D:/temp/scratch" className="h-8 w-full rounded-md border border-dp-line bg-dp-field px-2 text-(length:--text-ui)" />}
    </Field>
  ),
};

/** A card of a list: moved, removed, its title. */
export const Card: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      <ListCard label="Phase Review" index={0} count={2} head={<CommitField value="Review" label="Phase" onCommit={() => {}} />} moveUp="Move up" moveDown="Move down" remove="Remove" onMove={() => {}} onRemove={() => {}}>
        <p className="text-(length:--text-ui) text-dp-text-2">What the card holds.</p>
      </ListCard>
      <ListCard label="Role Fixer" title="Fixer" index={1} count={2} head={<CommitField value="Fixer" label="Role" onCommit={() => {}} />} moveUp="Move up" moveDown="Move down" remove="Remove" onMove={() => {}} onRemove={() => {}}>
        <p className="text-(length:--text-ui) text-dp-text-2">A card titled by its name.</p>
      </ListCard>
    </div>
  ),
};
