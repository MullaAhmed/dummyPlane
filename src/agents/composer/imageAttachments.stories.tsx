import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { ImageChips, type ImageAttachment } from "./imageAttachments";

/** A drawn picture standing for a pasted one. */
const picture = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect width="64" height="48" fill="${fill}"/><circle cx="20" cy="18" r="8" fill="#fff" opacity=".7"/></svg>`)}`;

const images = (count: number): ImageAttachment[] =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1, url: picture(["#5c86e0", "#86a174", "#e8603a"][i % 3]), path: Promise.resolve(null) }));

/** The chips, each ✕ taking its own away. */
function Chips({ count }: { count: number }) {
  const [shown, setShown] = useState(() => images(count));
  return (
    <div className="dp-glass-strong flex w-96 flex-wrap items-center gap-1 rounded-lg p-2">
      <ImageChips images={shown} onRemove={(gone) => setShown((all) => all.filter((image) => image !== gone))} onMouseDown={(e) => e.preventDefault()} />
      {shown.length === 0 && <span className="text-xs text-dp-text-3">No image: the list draws nothing.</span>}
    </div>
  );
}

const meta = {
  title: "Agents/ImageChips",
  component: ImageChips,
  args: { images: [], onRemove: () => undefined, onMouseDown: () => undefined },
} satisfies Meta<typeof ImageChips>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One pasted image. */
export const One: Story = { render: () => <Chips count={1} /> };
/** Several: the chips wrap with the field. */
export const Several: Story = { render: () => <Chips count={7} /> };
/** None. */
export const None: Story = { render: () => <Chips count={0} /> };
