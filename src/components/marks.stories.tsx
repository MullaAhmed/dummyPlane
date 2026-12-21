import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_GROUPS, LONG_TEXT } from "@sb/fixtures";
import { STEP_COLOR } from "@/canvas/overlay/timeline";
import type { StepState } from "@/nodes/steps";
import { RoleMark, STEP_LOOK } from "./marks";

const COLORS = ["var(--dp-accent)", "var(--dp-ok)", "var(--dp-wait)", "var(--dp-danger)", "var(--dp-text-3)"];
const STEPS: [StepState, string][] = [
  ["fait", "Done"],
  ["en_cours", "Under way"],
  ["a_venir", "To come"],
  ["echec", "Failed"],
];

const meta = {
  title: "Primitives/Marks",
  component: RoleMark,
  args: { color: "var(--dp-accent)" },
} satisfies Meta<typeof RoleMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A group's or a role's colour: a short bar. */
export const Role: Story = {};

/** Alone (a terminal's header), it takes a `label` and is named for screen readers. */
export const Labelled: Story = { args: { label: "Reviewer" } };

/** Beside names, as the Agents panel lists its groups: the bar is decoration there. */
export const BesideNames: Story = {
  render: () => (
    <ul className="grid w-64 grid-cols-1 gap-1 text-(length:--text-ui) text-dp-text">
      {[...EXAMPLE_GROUPS.map((group) => group.name), "No group", LONG_TEXT].map((name, i) => (
        <li key={name} className="flex items-center gap-1.5">
          <RoleMark color={COLORS[i % COLORS.length]} />
          <span className="truncate">{name}</span>
        </li>
      ))}
    </ul>
  ),
};

/** A step on its frieze's track (`STEP_LOOK`): told apart by shape as much as colour. */
export const Steps: Story = {
  render: () => (
    <ul className="grid gap-3 text-xs text-dp-text-2">
      {STEPS.map(([state, name]) => (
        <li key={state} className="flex items-center gap-3">
          <span className="flex h-4 w-6 items-center justify-center">
            <span className={STEP_LOOK[state]} style={{ color: STEP_COLOR[state] }} />
          </span>
          {name} <span className="font-mono text-dp-text-3">{state}</span>
        </li>
      ))}
    </ul>
  ),
};

/** A frieze of steps in a row, as under a terminal. */
export const Frieze: Story = {
  render: () => (
    <div className="flex h-4 items-center gap-2">
      {(["fait", "fait", "en_cours", "a_venir", "a_venir"] as StepState[]).map((state, i) => (
        <span key={i} className={STEP_LOOK[state]} style={{ color: STEP_COLOR[state] }} />
      ))}
    </div>
  ),
};
