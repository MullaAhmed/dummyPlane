import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { LONG_TEXT, ipcError, withFixtures } from "@sb/fixtures";
import { imageFrame } from "@sb/fixtures/nodes-program";
import type { AppErrorKind } from "@/ipc/invoke";
import { Picture, Placeholder } from "./image";

const reads = () => withFixtures({ ipc: { read_output_image: () => imageFrame() } });
const refused = (kind: AppErrorKind) => withFixtures({ ipc: { read_output_image: () => { throw ipcError(kind, "refused"); } } });

const meta = {
  title: "Outputs/Picture",
  component: Picture,
  args: { path: "D:/shots/sign-in.png", alt: "The sign-in page" },
  render: (args) => (
    <div className="w-[528px] rounded-xl border border-dp-line bg-dp-surface p-4">
      <Picture {...args} />
    </div>
  ),
  parameters: { ...reads(), docs: { story: { height: "240px" } } },
} satisfies Meta<typeof Picture>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A thumbnail, 160 px wide; a click enlarges it. */
export const Thumbnail: Story = {};
/** Wider, with a caption cut at two lines. */
export const Captioned: Story = { args: { width: 320, caption: LONG_TEXT } };
/** While the file is read. */
export const Loading: Story = { parameters: withFixtures({ ipc: { read_output_image: () => new Promise(() => {}) } }) };
/** No such file. */
export const NotFound: Story = { args: { path: "D:/shots/gone.png" }, parameters: refused("notFound") };
/** Larger than 20 MB. */
export const TooLarge: Story = { parameters: refused("tooLarge") };
/** Refused: not an image. */
export const Refused: Story = { parameters: refused("invalidInput") };
/** Not an absolute local path. */
export const RelativePath: Story = { args: { path: "shots/sign-in.png" }, parameters: refused("invalidInput") };
/** The file system refused it. */
export const Unreadable: Story = { parameters: refused("io") };
/** The thumbnail enlarged in its dialog. */
export const Enlarged: Story = {
  parameters: { docs: { story: { height: "640px" } } },
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole("button", { name: /sign-in page/i }));
  },
};

/** The placeholder alone, each reason. */
export const Placeholders: Story = {
  render: () => (
    <div className="flex w-[528px] flex-wrap gap-3">
      {(["notFound", "refused", "path", "tooLarge", "unreadable", "broken", "web"] as const).map((reason) => (
        <div key={reason} className="w-40">
          <Placeholder reason={reason} alt="The sign-in page" path="D:/shots/sign-in-with-a-very-long-file-name.png" />
        </div>
      ))}
    </div>
  ),
};
