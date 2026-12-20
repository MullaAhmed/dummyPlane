import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { ELSEWHERE, MANY_WORKSPACES, SHELL_WORKSPACES, seedElsewhere, seedUsage } from "@sb/fixtures/shell";
import { updatesStore } from "@/app/updates";
import { workspacesStore } from "@/store/workspaces";
import { ProjectPicker } from "./ProjectPicker";
import { SearchField } from "./SearchField";
import { TitleBar } from "./TitleBar";
import { UpdateChip } from "./UpdateDialog";
import { UsageMeter } from "./UsageMeter";
import { WaitingElsewhere } from "./WaitingElsewhere";
import { WorkingCount } from "./WorkingCount";
import { WorkspaceTabs } from "./WorkspaceTabs";

const APP_NAME = <span className="text-(length:--text-ui) font-medium text-dp-text">dummyPlane</span>;

/** The one floating bar as a project's view fills it: the project, its workspaces' tabs, the search, the usage. */
function ProjectBar() {
  return (
    <TitleBar
      leading={
        <>
          <ProjectPicker />
          <WaitingElsewhere />
        </>
      }
      tabs={<WorkspaceTabs />}
      center={<SearchField />}
      trailing={
        <>
          <UpdateChip />
          <UsageMeter />
          <WorkingCount />
        </>
      }
    />
  );
}

const world = { agents: EXAMPLE_AGENTS, groups: EXAMPLE_GROUPS, projects: exampleProjects(), workspaces: SHELL_WORKSPACES };

const meta = {
  title: "Shell/TitleBar",
  component: TitleBar,
  args: { leading: APP_NAME },
  parameters: { pad: 0, docs: { story: { height: "140px" } }, ...withFixtures({ ipc: { "plugin:window|is_maximized": false } }) },
} satisfies Meta<typeof TitleBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The app's name alone, as the start-up and crash screens have it: logo, name, window buttons, in a floating rounded bar. */
export const AppName: Story = {};

/** At home, no project open: no tabs, the search in the middle of the bar. */
export const Home: Story = {
  args: { center: <SearchField /> },
  parameters: withFixtures({ projects: exampleProjects(), open: null }),
};

/** A project open: picker, its tabs as pills, search, usage, the count of agents working. */
export const Project: Story = {
  render: () => <ProjectBar />,
  parameters: withFixtures({ ...world, apply: () => seedUsage() }),
};

/** Everything at once: an agent waiting in another project, an update, three CLIs' usage. */
export const EveryChip: Story = {
  render: () => <ProjectBar />,
  parameters: withFixtures({
    ...world,
    apply: () => {
      seedUsage({ claude: { session: 92, week: 74, fable: 40 }, codex: true });
      seedElsewhere(ELSEWHERE);
      updatesStore.setState({ available: { version: "0.10.0", notes: "" } });
    },
  }),
};

/** The bar over a picture: a frosted pane, the picture showing round it. */
export const OverPicture: Story = { ...Project, globals: { ground: "aurora" } };

/** At the window's 960 px minimum with an update waiting: the search gives way first, then the tabs; the window buttons never move. */
export const NarrowWindow: Story = {
  render: () => (
    <div style={{ width: 960 }}>
      <ProjectBar />
    </div>
  ),
  parameters: withFixtures({
    ...world,
    apply: () => {
      seedUsage({ claude: { session: 92, week: 74, fable: 40 } });
      updatesStore.setState({ available: { version: "0.10.0", notes: "" } });
    },
  }),
};

/** More workspaces than the bar holds: the search is its icon, the tabs scroll to the one on screen, a menu says how many are out of sight. */
export const ManyTabs: Story = {
  render: () => <ProjectBar />,
  parameters: withFixtures({
    ...world,
    workspaces: MANY_WORKSPACES,
    apply: () => {
      seedUsage();
      workspacesStore.setState({ activeId: "w-6" });
    },
  }),
};

/** A long project name: cut in the picker and in the search field. */
export const LongProjectName: Story = {
  render: () => <ProjectBar />,
  parameters: withFixtures({ ...world, projects: exampleProjects().map((p, i) => (i === 0 ? { ...p, name: LONG_TEXT } : p)) }),
};
