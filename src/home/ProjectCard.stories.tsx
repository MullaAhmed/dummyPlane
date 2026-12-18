import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within, screen } from "storybook/test";
import { EXAMPLE_AGENTS, exampleProjects, LONG_TEXT, withFixtures } from "@sb/fixtures";
import { ProjectCard } from "./ProjectCard";

const [open, dummyPlane, quiet] = exampleProjects();

const meta = {
  title: "Home/ProjectCard",
  component: ProjectCard,
  args: { project: open },
  render: (args) => (
    <div className="w-80">
      <ProjectCard {...args} />
    </div>
  ),
  parameters: withFixtures({ agents: EXAMPLE_AGENTS }),
} satisfies Meta<typeof ProjectCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Live agents, one waiting. */
export const Waiting: Story = {};
/** Live agents at work. */
export const Working: Story = { args: { project: dummyPlane } };
/** No agent live. */
export const Quiet: Story = { args: { project: quiet } };
/** The folder is gone: said on the card, which does not open. */
export const MissingFolder: Story = { args: { project: { ...quiet, missing: true } } };
/** A long name and path. */
export const LongName: Story = { args: { project: { ...open, name: LONG_TEXT, path: `D:/Projects/${"a-very-long-folder-name/".repeat(3)}example-project` } } };
/** Its ⋯ menu open. */
export const Menu: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /actions/i }));
    await screen.findByRole("menu");
  },
};
/** Renaming in place. */
export const Renaming: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /actions/i }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /rename/i }));
  },
};
