import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within, screen } from "storybook/test";
import { EXAMPLE_AGENTS, exampleProjects, LONG_TEXT, withFixtures } from "@sb/fixtures";
import type { HomeAgent } from "./homeView";
import { ProjectCard } from "./ProjectCard";

const [open, dummyPlane, quiet] = exampleProjects();

const agent = (name: string, task: string, more: Partial<HomeAgent> = {}): HomeAgent => ({
  id: name,
  name,
  task,
  cli: "claude",
  workspaceId: "w1",
  projectId: open.id,
  projectName: open.name,
  label: "Working",
  tone: "working",
  since: 1,
  live: true,
  needsYou: false,
  ...more,
});
const AGENTS_AT_WORK = [agent("Batman", "Fix the sign-in loop"), agent("Cyborg", "Login page speed", { label: "Ready", tone: "ready" })];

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

/** Its live agents, each with its task and state. */
export const Agents: Story = { args: { agents: AGENTS_AT_WORK } };
/** Two of its agents stand in Home's list above; the others are listed. */
export const SomeAbove: Story = { args: { project: dummyPlane, agents: AGENTS_AT_WORK, above: 2 } };
/** Agents of a canvas not read this run, one of them waiting: counted in one line. */
export const NotRead: Story = { args: { unread: 3, unreadWaiting: 1 } };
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
