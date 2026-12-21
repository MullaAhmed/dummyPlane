import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { SearchField } from "./SearchField";

const meta = {
  title: "Shell/SearchField",
  component: SearchField,
  parameters: { docs: { story: { height: "100px" } }, ...withFixtures({ projects: exampleProjects() }) },
} satisfies Meta<typeof SearchField>;

export default meta;
type Story = StoryObj<typeof meta>;

/** In a project: "Search in example-project" and its shortcut. */
export const InProject: Story = {};

/** At home: it searches the projects. */
export const Home: Story = { parameters: withFixtures({ projects: exampleProjects(), open: null }) };

/** A long project name is cut before the keycap. */
export const LongName: Story = { parameters: withFixtures({ projects: exampleProjects().map((p, i) => (i === 0 ? { ...p, name: LONG_TEXT } : p)) }) };

/** The title bar's room for the search (TitleBar's `search` container), `width` px of it. */
const inBar = (width: number) => () => (
  <div className="@container/search flex justify-end" style={{ width }}>
    <SearchField />
  </div>
);

/** A bar short of room: the shortcut goes first. */
export const NoShortcut: Story = { render: inBar(180) };

/** Shorter still: the icon alone, its hint saying the rest. */
export const IconOnly: Story = {
  render: inBar(28),
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByRole("button"));
    await screen.findByRole("tooltip");
  },
};
