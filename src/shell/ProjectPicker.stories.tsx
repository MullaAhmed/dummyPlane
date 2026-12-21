import type { Meta, StoryObj } from "@storybook/react-vite";
import { screen, userEvent, within } from "storybook/test";
import { LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { ProjectPicker } from "./ProjectPicker";

const meta = {
  title: "Shell/ProjectPicker",
  component: ProjectPicker,
  parameters: { docs: { story: { height: "360px" } }, ...withFixtures({ projects: exampleProjects() }) },
} satisfies Meta<typeof ProjectPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
  await screen.findByRole("menu");
};

/** The open project's name and a chevron. */
export const Closed: Story = {};

/** The menu: the open project ticked with Close on its row, the others, then every project. */
export const Open: Story = { play: openMenu };

/** A project whose folder is gone is greyed, with why. */
export const MissingFolder: Story = {
  parameters: withFixtures({ projects: exampleProjects().map((p) => (p.id === "p-example-index" ? { ...p, missing: true } : p)) }),
  play: openMenu,
};

/** No project open (the home screen): the button says "Project". */
export const NoneOpen: Story = { parameters: withFixtures({ projects: exampleProjects(), open: null }) };

/** No project at all: the way home is the only row. */
export const NoProjects: Story = { parameters: withFixtures({ projects: [] }), play: openMenu };

/** A long name and a long path: both cut. */
export const LongNames: Story = {
  parameters: withFixtures({
    projects: exampleProjects().map((p, i) => (i < 2 ? { ...p, name: LONG_TEXT, path: `D:/Projects/${"very-long-folder-name/".repeat(4)}${i}` } : p)),
  }),
  play: openMenu,
};
