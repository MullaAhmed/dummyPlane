import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, LONG_TEXT, exampleProjects, withFixtures } from "@sb/fixtures";
import { ELSEWHERE, SHELL_WORKSPACES, seedElsewhere, seedUsage } from "@sb/fixtures/shell";
import { updatesStore } from "@/app/updates";
import { BARS_GAP } from "./layout";
import { ProjectPicker } from "./ProjectPicker";
import { SearchField } from "./SearchField";
import { TitleBar } from "./TitleBar";
import { UpdateChip } from "./UpdateDialog";
import { UsageMeter } from "./UsageMeter";
import { WaitingElsewhere } from "./WaitingElsewhere";
import { WorkingCount } from "./WorkingCount";
import { WorkspaceTabs } from "./WorkspaceTabs";

const APP_NAME = <span className="text-(length:--text-ui) font-medium text-dp-text">dummyPlane</span>;

/** The bar as a project's view fills it. */
function ProjectBar() {
  return (
    <TitleBar
      leading={
        <>
          <ProjectPicker />
          <WaitingElsewhere />
        </>
      }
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

/** A project open: picker, search, usage, the count of agents working. */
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

/** The two floating bars, as the project view stacks them: the title bar, then the tabs, only as wide as they are. */
export const WithTabs: Story = {
  render: () => (
    <>
      <ProjectBar />
      <div style={{ paddingTop: BARS_GAP }}>
        <WorkspaceTabs />
      </div>
    </>
  ),
  parameters: withFixtures({ ...world, apply: () => seedUsage() }),
};

/** The two bars over a picture: frosted panes, the picture showing round and between them. */
export const OverPicture: Story = { ...WithTabs, globals: { ground: "aurora" } };

/** At the window's 960 px minimum with an update waiting: the window buttons never move; the search field is squeezed to a sliver, and today its icon and keycap spill under the update chip. */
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

/** A long project name: cut in the picker and in the search field. */
export const LongProjectName: Story = {
  render: () => <ProjectBar />,
  parameters: withFixtures({ ...world, projects: exampleProjects().map((p, i) => (i === 0 ? { ...p, name: LONG_TEXT } : p)) }),
};
