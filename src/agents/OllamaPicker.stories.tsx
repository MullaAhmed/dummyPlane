import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn, userEvent } from "storybook/test";
import { fails, withFixtures } from "@sb/fixtures";
import { found, press } from "@sb/fixtures/agentsArea";
import { OllamaPicker } from "./OllamaPicker";

const models = (list: string[]) => withFixtures({ ipc: { list_ollama_models: list } });

const meta = {
  title: "Agents/OllamaPicker",
  component: OllamaPicker,
  args: { aiderAvailable: true, onBack: fn(), onPick: fn(), onPull: fn() },
  decorators: [
    (Story) => (
      <div className="dp-glass-strong flex w-72 flex-col rounded-md p-1 pb-3">
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { story: { height: "620px", autoplay: true } }, ...models(["llama3.2:3b", "qwen2.5-coder:7b"]) },
} satisfies Meta<typeof OllamaPicker>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Two models installed: a press picks one in the mode chosen. The others are suggested. */
export const Default: Story = {};

/** The server has not answered yet. */
export const Reading: Story = { parameters: withFixtures({ ipc: { list_ollama_models: () => new Promise(() => {}) } }) };

/** No model installed. */
export const NoModels: Story = { parameters: models([]) };

/** Many models, one with a very long name: the list scrolls. */
export const ManyModels: Story = {
  parameters: models([
    "llama3.2:3b",
    "qwen2.5-coder:7b",
    "deepseek-r1:8b",
    "mistral:7b",
    "gemma3:12b",
    "phi4:14b",
    "registry.example.test/library/a-very-long-model-name-for-the-sign-in-flow:32b-instruct-q4_K_M",
  ]),
};

/** The server does not answer: its words, Try again, Pull greyed, no suggestion. */
export const ServerDown: Story = {
  parameters: withFixtures({ ipc: { list_ollama_models: fails("io", "could not connect to 127.0.0.1:11434: connection refused") } }),
};

/** Aider not found: only Chat can be chosen. */
export const NoAider: Story = { args: { aiderAvailable: false } };

/** A name `ollama` would not take. */
export const InvalidName: Story = {
  play: async () => {
    const field = await found("input");
    await userEvent.type(field, "--not a model");
    await press('form button[type="submit"]');
  },
};
