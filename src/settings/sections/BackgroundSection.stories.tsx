import type { Meta, StoryObj } from "@storybook/react-vite";
import { groundStore } from "@/app/ground";
import { inForm } from "@sb/fixtures/settings";
import { BackgroundSection } from "./BackgroundSection";

const meta = {
  title: "Settings/Background",
  component: BackgroundSection,
  decorators: [inForm],
  globals: { palette: "glass" },
  parameters: { docs: { story: { height: "700px" } } },
} satisfies Meta<typeof BackgroundSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A made-up picture, as a data URL: no file is read. */
const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#27324a"/><circle cx="460" cy="120" r="90" fill="#e8c37a"/><path d="M0 330 L170 180 L300 300 L420 220 L640 380 L640 400 L0 400 Z" fill="#161b2b"/></svg>',
)}`;

/** A built-in ground chosen: no Blur, there is nothing to blur. */
export const BuiltIn: Story = {};

// After the story is up: the toolbar's ground is set as it mounts.
const withPicture = (blur: number, dim: number): Story["play"] => async () => {
  groundStore.setState({ settings: { id: "image", file: "example.png", dim, blur }, imageUrl: PICTURE });
};

/** The user's own picture: Replace and Remove, and its Blur. */
export const Picture: Story = { play: withPicture(0, 0.4) };

/** The picture dimmed and blurred. */
export const PictureBlurred: Story = { play: withPicture(24, 0.7) };
