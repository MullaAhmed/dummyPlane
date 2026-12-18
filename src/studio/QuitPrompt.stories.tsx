import type { Meta, StoryObj } from "@storybook/react-vite";
import { withFixtures } from "@sb/fixtures";
import { seedTabs } from "@sb/fixtures/canvasStudio";
import { QuitPrompt } from "./QuitPrompt";

const quitting = (files: string[]) =>
  withFixtures({
    apply: () => {
      seedTabs(files.map((path) => ({ path, text: "export const a = 1;\n", draft: "export const a = 2;\n" })));
      seedTabs.quit();
    },
  });

const meta = {
  title: "Studio/QuitPrompt",
  component: QuitPrompt,
  parameters: { docs: { story: { height: "360px" } }, ...quitting(["src/auth/session.ts"]) },
} satisfies Meta<typeof QuitPrompt>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One unsaved file. */
export const OneFile: Story = {};
/** Several. */
export const SeveralFiles: Story = { parameters: quitting(["src/auth/session.ts", "src/app.tsx", "docs/sign-in.md"]) };
