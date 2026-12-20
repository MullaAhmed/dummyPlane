import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusDot, type DotState } from "./StatusDot";

const STATES: DotState[] = ["working", "waiting", "idle", "done", "starting", "stopped", "asleep", "error"];

/** A dot as the app shows it, 8 px, with the state's name beside it for the story only. */
function Named({ state, label }: { state: DotState; label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-(length:--text-ui) text-dp-text-2">
      <StatusDot state={state} label={label} />
      <span className="font-mono">{state}</span>
    </span>
  );
}

const meta = {
  title: "Nodes/Terminal/StatusDot",
  component: StatusDot,
  args: { state: "working" },
  argTypes: { state: { control: "inline-radio", options: STATES } },
  render: (args) => <Named state={args.state} label={args.label} />,
} satisfies Meta<typeof StatusDot>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Working: a solid dot of the ink. */
export const Working: Story = { args: { state: "working" } };
/** Waiting for the user: a dot in a ring, the only one that moves (a slow breath; slower under reduced motion). */
export const Waiting: Story = { args: { state: "waiting" } };
/** Ready (at rest, `idle`): a ring of the text's second ink. */
export const Ready: Story = { args: { state: "idle" } };
/** Done: a ring of the ok green. */
export const Done: Story = { args: { state: "done" } };
/** Starting: the quiet ring. */
export const Starting: Story = { args: { state: "starting" } };
/** Stopped (its process ended): a hollow square, a step quieter than Ready. */
export const Stopped: Story = { args: { state: "stopped" } };
/** Asleep: stopped to free its memory, a message wakes it. A broken ring: round, as what can go on. */
export const Asleep: Story = { args: { state: "asleep" } };
/** Error: a solid square of the danger red. */
export const Errored: Story = { name: "Error", args: { state: "error" } };

/** Alone, the dot is named for screen readers (`label`): the `@` list's use. */
export const Labelled: Story = { args: { state: "waiting", label: "Thor is waiting" } };

/** Large, 16 px: the mark of a terminal's card on a zoomed-out canvas. */
export const Large: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-8">
      {STATES.map((state) => (
        <span key={state} className="inline-flex items-center gap-3 text-(length:--text-ui) text-dp-text-2">
          <StatusDot state={state} large />
          {state}
        </span>
      ))}
    </div>
  ),
};

/** Every state in a row: shapes apart in every palette, not by colour alone. */
export const AllStates: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-6">
      {STATES.map((state) => (
        <Named key={state} state={state} />
      ))}
    </div>
  ),
};
