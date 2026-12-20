import type { Meta, StoryObj } from "@storybook/react-vite";
import { LONG_TEXT, PROJECT_ID, exampleProjects, withFixtures } from "@sb/fixtures";
import { nodeRecord, seedRecords } from "@sb/fixtures/nodes";
import { fleetTypesStore } from "@/fleetTypes/store";
import { FleetTypeMark } from "./FleetTypeMark";

const typed = (name: string, typeId: string, description = "Plans, builds and verifies.") =>
  withFixtures({
    projects: exampleProjects(),
    apply: () => {
      seedRecords({ "ft-1": nodeRecord("fleet", { name: "Atlas", fleetTypeId: typeId }) });
      fleetTypesStore.setState({ status: { [PROJECT_ID]: "ready" }, byProject: { [PROJECT_ID]: { types: [{ id: "audit", name, description, playbook: "", roles: [], phases: [], switches: {}, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null }] } as never } });
    },
  });

const meta = {
  title: "Nodes/Fleet/FleetTypeMark",
  component: FleetTypeMark,
  args: { nodeId: "ft-1" },
  render: (args) => (
    <div className="@container/head flex h-9 w-[520px] items-center gap-2 px-3">
      <span className="dp-chrome-name font-medium text-dp-text">Atlas</span>
      <FleetTypeMark {...args} />
    </div>
  ),
  parameters: { ...typed("Design audit", "audit"), docs: { story: { height: "100px" } } },
} satisfies Meta<typeof FleetTypeMark>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The fleet's type, its description in the hint. */
export const Typed: Story = {};
/** A long name is cut in the tag. */
export const LongTypeName: Story = { parameters: typed(LONG_TEXT, "audit") };
/** A type deleted since: said in the wait tone. */
export const Deleted: Story = { parameters: typed("Design audit", "gone") };
