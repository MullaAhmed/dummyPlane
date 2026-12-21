import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleFleetTypes, inPane } from "@sb/fixtures/settings";
import { FleetTemplateGallery } from "./FleetTemplateGallery";
import { FLEET_TYPE_TEMPLATES } from "./templates";

const meta = {
  title: "Fleets/FleetTemplateGallery",
  component: FleetTemplateGallery,
  args: { templates: FLEET_TYPE_TEMPLATES, types: [], onPick: () => {} },
  decorators: [inPane(640)],
  parameters: { docs: { story: { height: "680px" } } },
} satisfies Meta<typeof FleetTemplateGallery>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every template. */
export const All: Story = {};

/** One already in the repo says so. */
export const SomeAdded: Story = { args: { types: [{ ...exampleFleetTypes()[0], name: "Code review" }] } };
