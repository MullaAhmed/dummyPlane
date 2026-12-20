import type { Meta, StoryObj } from "@storybook/react-vite";
import { DEFAULT_GROUND_SETTINGS, groundStore, type GroundSettings } from "@/app/ground";
import { withFixtures } from "@sb/fixtures";
import { inForm } from "@sb/fixtures/settings";
import { BackgroundSection } from "./BackgroundSection";

const meta = {
  title: "Settings/Background",
  component: BackgroundSection,
  decorators: [inForm],
  parameters: { docs: { story: { height: "900px" } } },
} satisfies Meta<typeof BackgroundSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A made-up picture, as a data URL: no file is read. */
const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#27324a"/><circle cx="460" cy="120" r="90" fill="#e8c37a"/><path d="M0 330 L170 180 L300 300 L420 220 L640 380 L640 400 L0 400 Z" fill="#161b2b"/></svg>',
)}`;

/** The background and the glass as a story asks for them, over what the toolbar chose. */
const set = (patch: Partial<GroundSettings>) => groundStore.setState((s) => ({ settings: { ...s.settings, ...patch } }));
const glass = (patch: Partial<GroundSettings>) => withFixtures({ apply: () => set(patch) });
const aurora = { ground: "aurora" };

/** Plain, the default: the canvas and its dots, no Dim; the three glass sliders below. */
export const Plain: Story = {};

/** A built-in picture chosen: its Dim, no Blur (there is nothing to blur). */
export const BuiltIn: Story = { globals: aurora };

// After the story is up: the toolbar's ground is set as it mounts.
const withPicture = (blur: number, dim: number): Story["play"] => async () => {
  groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "image", file: "example.png", dim, blur }, imageUrl: PICTURE });
};

/** The user's own picture: Replace and Remove, its Dim and its Blur. */
export const Picture: Story = { play: withPicture(0, 0.45) };

/** The picture dimmed and blurred to the most. */
export const PictureBlurred: Story = { play: withPicture(40, 0.85) };

/** The user's picture kept while a built-in shows: it stays a choice, with Replace and Remove. */
export const PictureKept: Story = {
  globals: aurora,
  play: async () => {
    set({ file: "example.png" });
    groundStore.setState({ imageUrl: PICTURE });
  },
};

/** Frost at none: the preview's pane blurs nothing. */
export const FrostNone: Story = { globals: aurora, parameters: glass({ frost: 0 }) };

/** Frost at its most, 40 px. */
export const FrostMost: Story = { globals: aurora, parameters: glass({ frost: 40 }) };

/** Opacity at its least, 55%: the most of the picture shows through the panes. */
export const OpacityLeast: Story = { globals: aurora, parameters: glass({ opacity: 0.55 }) };

/** Opacity at 100%: solid panes. */
export const OpacityFull: Story = { globals: aurora, parameters: glass({ opacity: 1 }) };

/** Terminal opacity at Expressive's least, 50%. */
export const TerminalOpacityLeast: Story = { globals: { ...aurora, palette: "expressive" }, parameters: glass({ terminalOpacity: 0.5 }) };

/** Terminal opacity at 100%. */
export const TerminalOpacityFull: Story = { globals: aurora, parameters: glass({ terminalOpacity: 1 }) };

/** Calm holds its floors: a saved 45% Dim reads 55%, a saved 50% Terminal opacity reads 85%. */
export const CalmFloors: Story = { globals: { ...aurora, palette: "calm" }, parameters: glass({ dim: 0.45, terminalOpacity: 0.5 }) };
