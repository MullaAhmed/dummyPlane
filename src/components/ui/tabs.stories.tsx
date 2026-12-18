import type { Meta, StoryObj } from "@storybook/react-vite";
import { GitBranch, History, ListChecks } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

const VIEWS = [
  { value: "changes", label: "Changes", Icon: ListChecks },
  { value: "history", label: "History", Icon: History },
  { value: "branches", label: "Branches", Icon: GitBranch },
];

interface Shape {
  variant?: "default" | "line";
  orientation?: "horizontal" | "vertical";
  icons?: boolean;
  disabled?: string;
}

function Views({ variant, orientation, icons, disabled }: Shape) {
  return (
    <Tabs defaultValue="changes" orientation={orientation} className="w-96">
      <TabsList variant={variant}>
        {VIEWS.map(({ value, label, Icon }) => (
          <TabsTrigger key={value} value={value} disabled={value === disabled}>
            {icons && <Icon data-icon="inline-start" />}
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {VIEWS.map(({ value, label }) => (
        <TabsContent key={value} value={value} className="rounded-lg border border-dp-line bg-dp-surface p-3 text-(length:--text-ui) text-dp-text-2">
          The page of {label}.
        </TabsContent>
      ))}
    </Tabs>
  );
}

const meta = {
  title: "Primitives/Tabs",
  component: Tabs,
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The default list: a soft box, the chosen tab bordered in the accent. */
export const Default: Story = { render: () => <Views /> };

/** The line list: the chosen tab underlined. */
export const Line: Story = { render: () => <Views variant="line" /> };

/** Vertical. */
export const Vertical: Story = { render: () => <Views orientation="vertical" /> };

/** Vertical, with the line. */
export const VerticalLine: Story = { render: () => <Views orientation="vertical" variant="line" /> };

/** With an icon before each label. */
export const WithIcons: Story = { render: () => <Views icons /> };

/** A tab out of reach. */
export const Disabled: Story = { render: () => <Views disabled="branches" /> };

/** Both lists in both directions. */
export const AllVariants: Story = {
  render: () => (
    <div className="grid w-max grid-cols-2 gap-6">
      <Views />
      <Views variant="line" />
      <Views orientation="vertical" />
      <Views orientation="vertical" variant="line" />
    </div>
  ),
};
