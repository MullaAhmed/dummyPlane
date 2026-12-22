import type { Meta, StoryObj } from "@storybook/react-vite";
import { exampleProjects, withFixtures } from "@sb/fixtures";
import { BIG, HOOK, MANY, MODE, NOTES, ODD, REVIEW, SERVER, setupIpc, waitingOf } from "@sb/fixtures/setup";
import type { StartPlace } from "@/agents/startQuestion";
import type { SetupWaiting } from "../types";
import { SetupActs } from "./acts";
import SetupQuestion from "./SetupQuestion";

const done = (now: SetupWaiting) => () => Promise.resolve({ status: "done" as const, saved: true, now });
const FIRST = waitingOf([{ ...HOOK, change: "new", files: [] }, SERVER, MODE, { ...REVIEW, change: "new", files: [] }, NOTES]);
const CHANGED = waitingOf([HOOK, REVIEW]);
const place = (program: StartPlace["program"] = "claude"): StartPlace => ({ projectId: "p", program });

/** The question before an agent you start, when the project's setup is not approved. */
const meta = {
  title: "Library/SetupQuestion",
  component: SetupQuestion,
  args: { project: "example-project", place: place(), waiting: FIRST, onAnswer: (answer) => console.info("answer", answer) },
  decorators: [
    (Story) => (
      <SetupActs value={{ approve: done(waitingOf([])), startWithout: done(waitingOf([])), takeBack: () => Promise.resolve(0) }}>
        <Story />
      </SetupActs>
    ),
  ],
  parameters: { docs: { story: { height: "760px" } }, ...withFixtures({ projects: exampleProjects(), ipc: setupIpc(FIRST) }) },
} satisfies Meta<typeof SetupQuestion>;

export default meta;
type Story = StoryObj<typeof meta>;

const press =
  (...selectors: string[]): Story["play"] =>
  async () => {
    for (const selector of selectors) {
      for (let i = 0; i < 60 && !document.querySelector(selector); i++) await new Promise((next) => setTimeout(next, 50));
      document.querySelector<HTMLElement>(selector)!.click();
    }
  };

/** The first time: all of the setup, what runs first. */
export const FirstTime: Story = {};
/** A project that comes with much at once: hooks, servers, code, rights, then texts. */
export const ManyThings: Story = { args: { waiting: waitingOf(MANY) } };
/** A part changed since it was approved: that part alone. */
export const Changed: Story = { args: { waiting: CHANGED } };
/** What changed in a skill; a file that may hold a secret is not shown. */
export const ChangesShown: Story = { args: { waiting: CHANGED }, play: press('[data-waits="review-a-change"] [data-show-changes]') };
/** One cannot be checked, one hides characters: the rest can still be approved. */
export const HeldAndHidden: Story = { args: { waiting: waitingOf([ODD, BIG, NOTES]) } };
/** Texts only: nothing here runs a program. */
export const TextsOnly: Story = { args: { waiting: waitingOf([REVIEW, NOTES]) } };
/** Gemini CLI and Grok Build cannot start without it. */
export const Gemini: Story = { args: { place: place("gemini"), waiting: waitingOf([SERVER, NOTES]) } };
/** It changed while it was read: nothing was started, the new list stands there. */
export const ChangedWhileRead: Story = {
  args: { waiting: CHANGED },
  decorators: [
    (Story) => (
      <SetupActs value={{ approve: () => Promise.resolve({ status: "changed", now: waitingOf([{ ...HOOK, shown: "node scripts/lint.mjs --all", fingerprint: "other" }, REVIEW]) }), startWithout: done(waitingOf([])), takeBack: () => Promise.resolve(0) }}>
        <Story />
      </SetupActs>
    ),
  ],
  play: press("[data-approve]"),
};
/** The app could not read its own list of approvals. */
export const Fault: Story = { args: { waiting: waitingOf([HOOK, NOTES], { fault: true, subfolders: false }) } };
/** Before a message to a chat that would work without a check. */
export const HoldsAMessage: Story = { args: { place: { ...place("claude"), message: true }, waiting: CHANGED } };
