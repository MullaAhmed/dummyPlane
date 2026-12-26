import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { Reach, WebAccess } from "@/ipc/webAccess";
import { WebAccessView, type Shown } from "./WebAccessSection";

const shut: Reach = { on: false, url: null, problem: null };
const off: WebAccess = { url: null, wifi: shut, tailscale: shut, devices: [] };
const pc: WebAccess = { ...off, url: "http://dummyplane.localhost:4680" };
const wifi: Reach = { on: true, url: "http://192.168.1.20:4680", problem: null };
const tailscale: Reach = { on: true, url: "https://my-pc.tail1234.ts.net:4680", problem: null };
const blocked = (problem: Reach["problem"]): Reach => ({ on: true, url: null, problem });

/** Not a real code: the corners of one and a pattern, at the size a link's has. */
const qr = {
  size: 29,
  path: [
    ...[[0, 0], [22, 0], [0, 22]].map(([x, y]) => `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}v5h5v-5zM${x + 2} ${y + 2}h3v3h-3z`),
    ...Array.from({ length: 200 }, (_, i) => [8 + ((i * 7) % 13), (i * 5) % 29]).map(([x, y]) => `M${x} ${y}h1v1h-1z`),
  ].join(""),
};
const shown: Shown = { way: "wifi", link: { url: "http://192.168.1.20:4680/pair#0AB1CD2EF3", seconds: 300, qr }, made: Date.now(), expired: false };

/** Settings › Web access: off, on this PC, over Wi-Fi and Tailscale, with a pairing link shown, and what is in the way. */
const meta = {
  title: "Settings/Web access",
  component: WebAccessView,
  args: { access: off, turning: [], shown: null, onToggle: fn(), onReach: fn(), onOpen: fn(), onCopy: fn(), onPair: fn(), onHide: fn(), onRemove: fn() },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong m-4 flex max-w-xl flex-col gap-6 rounded-xl p-6 text-dp-text">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof WebAccessView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {};
export const TurningOn: Story = { args: { turning: ["pc"] } };
export const On: Story = { args: { access: pc } };
export const OpeningTailscale: Story = { args: { access: pc, turning: ["tailscale"] } };
export const OtherDevices: Story = { args: { access: { ...pc, wifi, tailscale } } };
export const PairingLink: Story = { args: { access: { ...pc, wifi }, shown } };
export const PairingLinkExpired: Story = { args: { access: { ...pc, wifi }, shown: { ...shown, expired: true } } };
export const AnotherNetwork: Story = { args: { access: { ...pc, wifi: blocked("otherNetwork"), tailscale: blocked("signedOut") } } };
export const TailscaleMissing: Story = { args: { access: { ...pc, wifi: blocked("noNetwork"), tailscale: blocked("missing") } } };
export const TailscaleWithoutHttps: Story = { args: { access: { ...pc, tailscale: blocked("noHttps") } } };
export const Paired: Story = {
  args: {
    access: {
      ...pc,
      wifi,
      devices: [
        { id: "1", name: "Chrome", way: "pc", rights: ["chats", "app", "terminals"], paired: 0, seen: Date.now(), connected: true },
        { id: "2", name: "Safari on iPhone", way: "wifi", rights: ["chats"], paired: 0, seen: Date.now() - 26 * 3_600_000, connected: false },
      ],
    },
  },
};
