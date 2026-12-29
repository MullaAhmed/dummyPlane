import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, PROJECT_NAMES } from "@sb/fixtures";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "./select";

interface Shape {
  size?: "sm" | "default";
  open?: boolean;
  value?: string;
  disabled?: boolean;
  invalid?: boolean;
  position?: "item-aligned" | "popper";
  items?: string[];
}

/** One select of projects, its trigger and its list set by the story. */
function Pick({ size, open, value, disabled, invalid, position, items = [...PROJECT_NAMES] }: Shape) {
  return (
    <Select defaultOpen={open} defaultValue={value} disabled={disabled}>
      <SelectTrigger size={size} aria-label="Project" aria-invalid={invalid} className="w-56">
        <SelectValue placeholder="Choose a project" />
      </SelectTrigger>
      <SelectContent position={position}>
        {items.map((item) => (
          <SelectItem key={item} value={item}>
            {item}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const meta = {
  title: "Primitives/Select",
  component: Select,
  parameters: { docs: { story: { height: "440px" } } },
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Shut, with a value. */
export const Closed: Story = { render: () => <Pick value="dummyPlane" /> };

/** Nothing chosen: the placeholder in the third ink. */
export const Placeholder: Story = { render: () => <Pick /> };

/** The small trigger (28 px). */
export const Small: Story = { render: () => <Pick size="sm" value="dummyPlane" /> };

/** Disabled. */
export const Disabled: Story = { render: () => <Pick value="dummyPlane" disabled /> };

/** Marked invalid. */
export const Invalid: Story = { render: () => <Pick invalid /> };

/** A value far too long is cut in the trigger. */
export const LongText: Story = { render: () => <Pick value={LONG_TEXT} items={[LONG_TEXT, "example-index"]} /> };

/** Open (`popper`, the default): the list under the trigger, at least as wide as it. */
export const OpenPopper: Story = { render: () => <Pick open value="dummyPlane" /> };

/** Open, `item-aligned`: the chosen item lies over the trigger. No list of the app's asks for it. */
export const OpenItemAligned: Story = {
  render: () => (
    <div className="pt-24">
      <Pick open value="dummyPlane" position="item-aligned" />
    </div>
  ),
};

/** Groups with their labels, a separator and an item out of reach. */
export const Grouped: Story = {
  render: () => (
    <Select defaultOpen defaultValue="opus">
      <SelectTrigger aria-label="Model" className="w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectGroup>
          <SelectLabel>Claude</SelectLabel>
          <SelectItem value="opus">Opus</SelectItem>
          <SelectItem value="sonnet">Sonnet</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Codex</SelectLabel>
          <SelectItem value="codex">Codex</SelectItem>
          <SelectItem value="mini" disabled>
            Codex mini
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
};

/** A list longer than the window: the scroll arrows at its ends. */
export const LongList: Story = {
  render: () => <Pick open position="popper" value="Workspace 1" items={Array.from({ length: 40 }, (_, i) => `Workspace ${i + 1}`)} />,
};
