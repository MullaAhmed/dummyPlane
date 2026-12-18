import type { Meta, StoryObj } from "@storybook/react-vite";
import { userEvent, within } from "storybook/test";
import { PROJECT_ID, LONG_TEXT, exampleProjects, fails, withFixtures } from "@sb/fixtures";
import { EXAMPLE_SKILLS, inPane, openedSkill, skillsIpc } from "@sb/fixtures/settings";
import SkillsSection from "./SkillsSection";
import { skillsIntentStore } from "./skillsIntentStore";
import { dropUnsavedSkill } from "./unsavedSkill";

/** The half-typed skill lives in a module's own Map: each story starts without one. */
const fresh = () => dropUnsavedSkill(PROJECT_ID);

const base = (ipc = skillsIpc(), more: () => void = () => {}) =>
  withFixtures({
    projects: exampleProjects(),
    ipc,
    apply: () => {
      fresh();
      more();
    },
  });

const meta = {
  title: "Skills/SkillsSection",
  component: SkillsSection,
  decorators: [inPane(780)],
  parameters: { docs: { story: { height: "820px" } }, ...base() },
} satisfies Meta<typeof SkillsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Presses what `selector` names, once it is drawn. */
const press =
  (...selectors: string[]): Story["play"] =>
  async ({ canvasElement }) => {
    for (const selector of selectors) {
      let found: HTMLElement | null = null;
      for (let i = 0; i < 40 && !found; i++) {
        found = canvasElement.querySelector<HTMLElement>(selector);
        if (!found) await new Promise((r) => setTimeout(r, 50));
      }
      if (found) await userEvent.click(found);
    }
  };

/** The folders' skills, and one read. */
export const Skill: Story = {};

/** A skill of another folder: copy it, no edit. */
export const FromAnotherFolder: Story = { play: press('[data-skill-row="claude/design-review"]') };

/** The copy menu. */
export const CopyMenu: Story = { play: press("[data-skill-copy]") };

/** A new skill. */
export const New: Story = { play: press("[data-new-skill]") };

/** Editing one of dummyPlane's own. */
export const Editing: Story = { play: press("[data-skill-edit]") };

/** A name that is not a skill's name. */
export const BadName: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "New skill" }));
    await userEvent.type(await canvas.findByRole("textbox", { name: "Name" }), "Not A Name!");
  },
};

/** A draft another part of the app suggested. */
export const Suggested: Story = {
  parameters: base(skillsIpc(), () =>
    skillsIntentStore.setState({ intent: { kind: "new", projectId: PROJECT_ID, draft: { name: "cut-a-release", description: "Use when cutting a release.", body: "1. Run the tests.\n2. Write the notes." } } }),
  ),
};

/** Long name and description. */
export const LongText: Story = {
  parameters: base({
    ...skillsIpc([{ name: "a-skill-with-a-very-long-name-that-has-to-be-cut-in-the-list", description: LONG_TEXT, source: "dummyplane", extraFiles: 0 }]),
    skills_read: () => openedSkill(EXAMPLE_SKILLS[0], { name: "a-skill-with-a-very-long-name-that-has-to-be-cut-in-the-list", description: LONG_TEXT }),
  }),
};

/** A skill with no instructions, and one folder skipped. */
export const Skipped: Story = { parameters: base({ ...skillsIpc(EXAMPLE_SKILLS, 2), skills_read: () => openedSkill(EXAMPLE_SKILLS[0], { body: "" }) }) };

/** None yet. */
export const Empty: Story = { parameters: base(skillsIpc([])) };

/** Still reading. */
export const Loading: Story = { parameters: base({ skills_list: () => new Promise(() => {}) }) };

/** The list could not be read. */
export const ReadError: Story = { parameters: base({ skills_list: fails("io", "The skills folder could not be read.") }) };

/** One skill could not be read. */
export const SkillReadError: Story = { parameters: base({ ...skillsIpc(), skills_read: fails("io", "SKILL.md could not be read.") }) };

/** With no project open. */
export const NoProject: Story = { parameters: withFixtures({ projects: exampleProjects(), open: null, apply: fresh }) };
