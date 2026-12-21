import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { NodeBox, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import type { IpcAnswer } from "@sb/fixtures";
import { FileNode } from "./FileNode";

const MARKDOWN = `# Sign-in

The session cookie is **HttpOnly** and lasts 30 days.

- \`POST /auth/sign-in\`: email and password.
- \`POST /auth/sign-out\`: ends the session.

| Error | Meaning |
| --- | --- |
| 401 | Wrong email or password |
| 429 | Five tries a minute |
`;
const CODE = `export function redirectAfterSignIn(from: string | null): string {
  if (!from || !from.startsWith("/")) return "/";
  return from;
}
`;

const file = (path: string, answer: IpcAnswer) =>
  withFixtures({ projects: exampleProjects(), ipc: { studio_read: answer }, apply: () => seedRecords({ "file-1": nodeRecord("file", { path }) }) });

const meta = {
  title: "Nodes/File/FileNode",
  component: FileNode,
  args: { nodeId: "file-1" },
  render: (args) => (
    <NodeBox width={520} height={420}>
      <FileNode {...args} />
    </NodeBox>
  ),
  parameters: { ...file("docs/sign-in.md", { text: MARKDOWN }), docs: { story: { height: "480px" } } },
} satisfies Meta<typeof FileNode>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Markdown, rendered. */
export const Markdown: Story = {};
/** Code, in mono. */
export const Code: Story = { parameters: file("src/auth/redirect.ts", { text: CODE }) };
/** While it is read. */
export const Loading: Story = { parameters: file("docs/sign-in.md", () => new Promise(() => {})) };
/** It could not be read. */
export const ReadFailed: Story = { parameters: file("docs/gone.md", fails("notFound", "The system cannot find the file specified.")) };
/** An empty file. */
export const EmptyFile: Story = { parameters: file("notes.txt", { text: "" }) };
/** A very long path: cut, the name kept. */
export const LongPath: Story = { parameters: file("packages/example-project/src/features/authentication/sign-in/components/SignInFormErrorBoundary.tsx", { text: CODE }) };
/** No record: not found. */
export const Missing: Story = { args: { nodeId: "file-none" } };
