import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { InlineProblem } from "./InlineProblem";

const noop = () => {};
const ERROR = new Error("fatal: unable to access the remote: Could not resolve host\n    at push (git.rs:42)");

const meta = {
  title: "Primitives/InlineProblem",
  component: InlineProblem,
  args: { title: "The changes could not be read", place: "pane", tone: "error" },
  argTypes: {
    place: { control: "inline-radio", options: ["band", "pane", "list", "row"] },
    tone: { control: "inline-radio", options: ["error", "warning"] },
  },
  // A panel of its own, so each place shows where it sits.
  render: (args) => (
    <div className="flex min-h-48 w-[28rem] flex-col rounded-lg border border-dp-line bg-dp-surface">
      <InlineProblem {...args} />
    </div>
  ),
} satisfies Meta<typeof InlineProblem>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What failed, and nothing else. */
export const TitleOnly: Story = {};

/** With what to do next, and the error's first line in the code font. */
export const WithDetail: Story = { args: { next: "Check your connection, then try again.", error: ERROR } };

/** One way on. */
export const WithAction: Story = { args: { next: "Check your connection.", error: ERROR, action: { label: "Try again", onClick: noop } } };

/** The main way first (`primary`, in the accent), then another, outlined. */
export const TwoActions: Story = {
  args: {
    title: "git is not set up in this folder",
    next: "dummyPlane can start a repository here.",
    action: [
      { label: "Set up git", onClick: noop, primary: true },
      { label: "Open the folder", onClick: noop },
    ],
  },
};

/** A warning: the triangle, in the waiting tone. */
export const Warning: Story = { args: { tone: "warning", title: "Two notes could not be read", next: "Their files are not text.", role: "status" } };

/** A band across a panel, under its tabs. */
export const Band: Story = { args: { place: "band", next: "The list shows what was last read.", action: { label: "Read again", onClick: noop } } };

/** A line among a list's rows. */
export const InAList: Story = { args: { place: "list", title: "The history could not be read" } };

/** Bare, inside a row of its own. */
export const InARow: Story = {
  args: { place: "row", title: "The account could not be checked" },
  render: (args) => (
    <div className="flex w-[28rem] items-center justify-between gap-3 rounded-lg border border-dp-line bg-dp-surface px-3 py-2 text-(length:--text-ui) text-dp-text">
      <span>Claude</span>
      <InlineProblem {...args} />
    </div>
  ),
};

/** Each place with each tone. */
export const PlacesByTone: Story = {
  render: () => (
    <div className="grid w-max grid-cols-2 gap-4">
      {(["band", "pane", "list", "row"] as const).flatMap((place) =>
        (["error", "warning"] as const).map((tone) => (
          <div key={`${place}-${tone}`} className="flex w-80 flex-col rounded-lg border border-dp-line bg-dp-surface">
            <span className="px-2 py-1 font-mono text-xs text-dp-text-3">
              {place} · {tone}
            </span>
            <InlineProblem place={place} tone={tone} role={null} title="The list could not be read" />
          </div>
        )),
      )}
    </div>
  ),
};

/** A title, a next step and an error far too long: they wrap; the detail is cut after two lines. */
export const LongText: Story = { args: { title: LONG_TEXT, next: `${LONG_TEXT}.`, error: `${LONG_TEXT}. ${LONG_TEXT}.` } };
