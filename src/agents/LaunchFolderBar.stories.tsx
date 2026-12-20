import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_WORKSPACES, exampleProjects, PROJECT_ID, withFixtures } from "@sb/fixtures";
import { launchFolderKey } from "./launchFolder";
import { LaunchFolderBar } from "./LaunchFolderBar";

/** The workspace's folder and the recent ones, as saved. */
const at = (folder: string | null, recent: string[] = []) =>
  withFixtures({
    projects: exampleProjects(),
    workspaces: [{ ...EXAMPLE_WORKSPACES[0], folder }],
    settings: { [launchFolderKey(PROJECT_ID)]: { recent } },
  });

const meta = {
  title: "Agents/LaunchFolderBar",
  component: LaunchFolderBar,
  // The ＋ menu's width and surface.
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1">
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "200px" } }, ...at(null) },
} satisfies Meta<typeof LaunchFolderBar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The project's own folder, nothing recent. */
export const ProjectFolder: Story = {};

/** The project's folder, with folders used lately as chips. */
export const WithRecent: Story = {
  parameters: at(null, ["D:/Projects/example-project/api", "D:/Projects/example-project/web", "D:/Projects/example-index"]),
};

/** A folder of the workspace's own: the way back to the project's is by the heading. */
export const Custom: Story = {
  parameters: at("D:/Projects/example-project/web", ["D:/Projects/example-project/api", "D:/Projects/dummyPlane"]),
};

/** Long folder names: cut in the field, wrapped in the chips. */
export const LongNames: Story = {
  parameters: at("D:/Projects/example-project/packages/sign-in-flow-end-to-end-tests-and-fixtures", [
    "D:/Projects/example-project/packages/session-cookie-and-password-endpoints",
    "D:/Projects/example-project/packages/design-system-documentation-site",
  ]),
};

/** Compact (the group's window): the folder and its button only. */
export const Compact: Story = {
  args: { compact: true },
  parameters: at(null, ["D:/Projects/example-project/api"]),
};
