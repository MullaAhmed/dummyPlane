import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { withFixtures } from "@sb/fixtures";
import { exampleBoard, boardOf, nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PlanMenu } from "./PlanMenu";

const fleets = (names: string[], empty = false) =>
  withFixtures({
    apply: () =>
      seedRecords({
        "kb-pm": nodeRecord("kanban", empty ? boardOf([{ id: "todo", title: "To do", cards: [] }]) : exampleBoard()),
        ...Object.fromEntries(names.map((name, i) => [`f-${i}`, nodeRecord("fleet", { name })])),
      }),
  });

/** It is a row of a column's menu: the story opens that menu. */
const open = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button", { name: "Column menu" }));
  const item = await within(document.body).findByRole("menuitem", { name: /plan/i });
  if (!item.hasAttribute("data-disabled")) await userEvent.hover(item);
};

const meta = {
  title: "Nodes/Kanban/PlanMenu",
  component: PlanMenu,
  args: { boardId: "kb-pm", columnId: "todo" },
  render: (args) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          Column menu
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuItem>Add a card</DropdownMenuItem>
        <PlanMenu {...args} />
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  parameters: { ...fleets(["Atlas", "Atlas", "Releases"]), docs: { story: { height: "300px" } } },
  play: open,
} satisfies Meta<typeof PlanMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The workspace's fleets (two of one name are numbered), then a new one. */
export const WithFleets: Story = {};
/** No fleet yet: a new one only. */
export const NoFleet: Story = { parameters: fleets([]) };
/** A column with no card: greyed, and why. */
export const NoCards: Story = { parameters: fleets(["Atlas"], true) };
