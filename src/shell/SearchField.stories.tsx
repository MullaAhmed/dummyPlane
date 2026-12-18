import type { Meta, StoryObj } from "@storybook/react-vite";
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
