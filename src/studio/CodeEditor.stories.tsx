import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { LONG_TEXT } from "@sb/fixtures";
import { CodeEditor } from "./CodeEditor";

const TS = `import { createSession } from "./session";

/** Signs the user in and sends them where they were going. */
export async function signIn(user: User) {
  const session = await createSession(user.id);
  setCookie("session", session.token, { httpOnly: true, secure: true });
  return redirect(user.next ?? "/");
}
`;

function Editor({ path, text }: { path: string; text: string }) {
  const [value, setValue] = useState(text);
  return (
    <div className="h-80 max-w-3xl overflow-hidden rounded-xl border border-dp-line">
      <CodeEditor path={path} text={value} revision={{ id: 1, kind: "open" }} onChange={setValue} onSave={() => {}} />
    </div>
  );
}

const meta = {
  title: "Studio/CodeEditor",
  component: CodeEditor,
  args: { path: "src/auth/sign-in.ts", text: TS, revision: { id: 1, kind: "open" }, onChange: () => {}, onSave: () => {} },
  render: (args) => <Editor path={args.path} text={args.text} />,
  parameters: { docs: { story: { height: "360px" } } },
} satisfies Meta<typeof CodeEditor>;

export default meta;
type Story = StoryObj<typeof meta>;

/** TypeScript, highlighted in the palette's own colours. */
export const TypeScript: Story = {};
/** Markdown's source. */
export const Markdown: Story = { args: { path: "docs/sign-in.md", text: "# Sign in\n\nEmail and password, then a **session cookie**.\n\n- [x] endpoints\n- [ ] page\n\n```ts\nsignIn(user);\n```\n" } };
/** JSON. */
export const Json: Story = { args: { path: "package.json", text: '{\n  "name": "example-project",\n  "version": "0.3.0",\n  "private": true\n}\n' } };
/** A long line and many lines: both scroll. */
export const LongFile: Story = { args: { path: "notes.txt", text: Array.from({ length: 60 }, (_, i) => `${i + 1}. ${LONG_TEXT}`).join("\n") } };
/** An empty file. */
export const Empty: Story = { args: { path: "src/empty.ts", text: "" } };
