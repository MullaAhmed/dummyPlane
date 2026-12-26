import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { exampleProjects, fails, withFixtures, type IpcAnswers } from "@sb/fixtures";
import { seedTabs, type TabSeed } from "@sb/fixtures/canvasStudio";
import { CodeWorkspace } from "./CodeWorkspace";

const TREE = {
  truncated: false,
  entries: [
    { path: "docs", kind: "dir" },
    { path: "docs/sign-in.md", kind: "file" },
    { path: "src", kind: "dir" },
    { path: "src/auth", kind: "dir" },
    { path: "src/auth/session.ts", kind: "file" },
    { path: "src/auth/cookie.ts", kind: "file" },
    { path: "src/app.tsx", kind: "file" },
    { path: "package.json", kind: "file" },
    { path: "README.md", kind: "file" },
  ],
};

const SESSION = 'export async function signIn(user: User) {\n  const session = await createSession(user.id);\n  return redirect("/");\n}\n';

const ipc: IpcAnswers = {
  studio_tree: TREE,
  studio_read: { text: SESSION, version: "1" },
  studio_version: "1",
};

const studio = (tabs: TabSeed[] = [], answers: IpcAnswers = ipc) =>
  withFixtures({
    projects: exampleProjects(),
    ipc: answers,
    apply: () => {
      if (tabs.length > 0) seedTabs(tabs);
    },
  });

const meta = {
  title: "Studio/CodeWorkspace",
  component: CodeWorkspace,
  render: () => (
    <div className="dp-glass-strong dp-page relative flex h-[720px] w-full">
      <CodeWorkspace />
    </div>
  ),
  parameters: { pad: 0, docs: { story: { height: "720px" } }, ...studio([{ path: "src/auth/session.ts", text: SESSION }, { path: "docs/sign-in.md", text: "# Sign in\n\nA **session cookie**.\n" }]) },
} satisfies Meta<typeof CodeWorkspace>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two tabs, the tree, the file. */
export const Files: Story = {};
/** No file open. */
export const NoFile: Story = { parameters: studio([]) };
/** Unsaved changes: the tab says so, Save is live. */
export const Unsaved: Story = { parameters: studio([{ path: "src/auth/session.ts", text: SESSION, draft: `${SESSION}// next\n` }]) };
/** The disk moved under the changes: the decision bar. */
export const ChangedOnDisk: Story = { parameters: studio([{ path: "src/auth/session.ts", text: SESSION, draft: `${SESSION}// next\n`, patch: { disk: { version: "2" } } }]) };
/** A file that cannot be edited. */
export const Refused: Story = { parameters: studio([{ path: "public/logo.png", text: "", patch: { refused: "binary" } }]) };
/** A Markdown file, read. */
export const Markdown: Story = {
  parameters: studio([{ path: "docs/sign-in.md", text: "# Sign in\n\nEmail and password, then a **session cookie**.\n\n- endpoints\n- page\n" }]),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole("button", { name: /preview/i }));
  },
};
/** The tree could not be read. */
export const TreeFailed: Story = { parameters: studio([], { ...ipc, studio_tree: fails("io", "The project folder could not be read.") }) };
/** Closing a tab with unsaved changes asks. */
export const ClosingUnsaved: Story = {
  ...Unsaved,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getAllByRole("button", { name: /close.*session\.ts/i })[0]!);
  },
};
