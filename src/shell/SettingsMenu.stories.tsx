import type { Meta, StoryObj } from "@storybook/react-vite";
import { Settings } from "lucide-react";
import { screen, userEvent, within } from "storybook/test";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { autoArrangeStore } from "@/app/autoArrangeSetting";
import { followWaitingStore } from "@/app/followWaitingSetting";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { nativeNotificationsStore } from "@/app/nativeNotifications";
import { ToolButton } from "./buttons";
import { SettingsMenu } from "./SettingsMenu";

const switches = (on: boolean) =>
  withFixtures({
    projects: exampleProjects(),
    apply: () => {
      autoArrangeStore.setState({ enabled: on });
      followWaitingStore.setState({ enabled: on });
      nativeNotificationsStore.setState({ enabled: on });
      modelRouterStore.setState({ on });
    },
  });

const gear = (
  <ToolButton label="Settings">
    <Settings />
  </ToolButton>
);

const meta = {
  title: "Shell/SettingsMenu",
  component: SettingsMenu,
  args: { trigger: gear, side: "bottom", align: "start" },
  render: (args) => (
    <div className="w-max">
      <SettingsMenu {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "560px" } }, ...switches(true) },
} satisfies Meta<typeof SettingsMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu: Story["play"] = async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole("button"));
  await screen.findByRole("menu");
};

/** The gear alone. */
export const Closed: Story = {};
/** The two themes, the four switches on, then every setting. */
export const Open: Story = { play: openMenu };
/** The switches off. */
export const SwitchesOff: Story = { parameters: switches(false), play: openMenu };
