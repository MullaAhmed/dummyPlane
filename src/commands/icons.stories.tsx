import type { Meta, StoryObj } from "@storybook/react-vite";
import { ICONS, type IconName } from "./icons";

const names = Object.keys(ICONS) as IconName[];

/** One meaning, one glyph (docs/design-system.md, Icons): what the ring's chips, the menus' rows and the palette name. */
function IconMap({ only = names }: { only?: IconName[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-1">
      {only.map((name) => {
        const Glyph = ICONS[name];
        return (
          <div key={name} className="flex h-8 items-center gap-2 rounded-md px-2 text-(length:--text-ui) text-dp-text">
            <Glyph className="size-4 shrink-0 text-dp-text-2" />
            <span className="truncate font-mono text-xs">{name}</span>
          </div>
        );
      })}
    </div>
  );
}

const meta = {
  title: "Commands/Icons",
  component: IconMap,
  parameters: { docs: { story: { height: "640px" } } },
} satisfies Meta<typeof IconMap>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The whole map. */
export const All: Story = {};
