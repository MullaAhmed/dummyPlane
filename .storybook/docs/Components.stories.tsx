import type { Meta, StoryObj } from "@storybook/react-vite";
import { Gallery } from "@sb/blocks/Gallery";

// One story named as its title: the sidebar shows one row, first (main.ts), so Storybook opens on it.
const meta: Meta<typeof Gallery> = {
  title: "Components",
  component: Gallery,
  tags: ["!autodocs"],
  parameters: { pad: 0, controls: { disable: true } },
};
export default meta;

/** Every component of the app as a picture, by area. */
export const Components: StoryObj<typeof Gallery> = {};
