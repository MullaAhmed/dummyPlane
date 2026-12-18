import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT } from "@sb/fixtures";
import { DiffRow } from "./DiffRow";
import type { DiffLine } from "./review";

const LINES: DiffLine[] = [
  { kind: "hunk", text: "@@ -12,6 +12,8 @@ export function signIn(user: User)" },
  { kind: "ctx", old: 12, new: 12, text: "  const session = await createSession(user.id);" },
  { kind: "del", old: 13, text: "  return redirect(\"/\");" },
  { kind: "add", new: 13, text: "  setCookie(\"session\", session.token, { httpOnly: true, secure: true });" },
  { kind: "add", new: 14, text: "  return redirect(user.next ?? \"/\");" },
  { kind: "ctx", old: 14, new: 15, text: "}" },
  { kind: "meta", text: "\\ No newline at end of file" },
];

function Lines({ lines, remarks = false }: { lines: DiffLine[]; remarks?: boolean }) {
  return (
    <div className="max-w-2xl overflow-x-auto rounded-md border border-dp-line bg-dp-surface font-mono text-xs leading-5">
      {lines.map((line, i) => (
        <DiffRow key={i} line={line} onRemark={remarks ? () => {} : undefined} />
      ))}
    </div>
  );
}

const meta = {
  title: "Review/DiffRow",
  component: DiffRow,
  args: { line: LINES[3]! },
  render: () => <Lines lines={LINES} />,
} satisfies Meta<typeof DiffRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A hunk: header, context, a line removed, two added. */
export const Hunk: Story = {};
/** Lines that take a remark: the pointer says so. */
export const Remarkable: Story = { render: () => <Lines lines={LINES} remarks /> };
/** A long line scrolls, never wraps. */
export const LongLine: Story = { render: () => <Lines lines={[{ kind: "add", new: 40, text: `  // ${LONG_TEXT} ${LONG_TEXT}` }]} /> };
