import type { Meta, StoryObj } from "@storybook/react-vite";
import { Download, FileText } from "lucide-react";
import { fn } from "storybook/test";
import { LONG_TEXT } from "@sb/fixtures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AGENTS } from "./catalog";
import { brandTile, FIELD, FOOT, HEADING, LINK, MenuBack, META, NAME, NEUTRAL_TILE, NOTE, PROBLEM, ROW, SUB, TILE } from "./menuRows";

const meta = {
  title: "Agents/MenuBack",
  component: MenuBack,
  args: { onClick: fn(), children: "Shell" },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof MenuBack>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A view's way back, which names the view. */
export const Default: Story = {};

/** The longest title the menu gives it. */
export const LongName: Story = { args: { children: "Install Cursor (legacy CLI)" } };

/** The ＋ menu's one anatomy, every class of `menuRows` in place: heading, rows, note, error, field, link, foot. */
export const Anatomy: Story = {
  parameters: { docs: { story: { height: "460px" } } },
  render: (args) => (
    <div className="flex flex-col gap-1">
      <MenuBack onClick={args.onClick}>A view</MenuBack>
      <p className={`${HEADING} pt-2`}>A heading</p>
      <Button variant="ghost" className={ROW}>
        <span className={TILE} style={brandTile(AGENTS.claude.tint)}>
          <AGENTS.claude.Icon />
        </span>
        <span className="min-w-0 flex-1">
          <span className={NAME}>An agent's row, its brand tile</span>
          <span className={SUB}>Its second line</span>
        </span>
      </Button>
      <Button variant="ghost" className={ROW}>
        <span className={NEUTRAL_TILE}>
          <Download />
        </span>
        <span className="min-w-0 flex-1">
          <span className={NAME}>{LONG_TEXT}</span>
          <span className={SUB}>{LONG_TEXT}</span>
        </span>
      </Button>
      <Button variant="ghost" className={ROW}>
        <span className={NEUTRAL_TILE}>
          <FileText />
        </span>
        <span className={NAME}>One line only</span>
      </Button>
      <p className={META}>An empty or loading line</p>
      <p className={NOTE}>A note to read, under a field or a list.</p>
      <p className={PROBLEM}>An error, under what failed.</p>
      <Input aria-label="A field" placeholder="A field" className={FIELD} />
      <Button variant="link" className={`${LINK} mx-2`}>
        A text link
      </Button>
      <p className={FOOT}>The foot's sentence</p>
    </div>
  ),
};
