import type { Meta, StoryObj } from "@storybook/react-vite";
import { EXAMPLE_AGENTS, EXAMPLE_GROUPS, exampleProjects, withFixtures, type Fixtures } from "@sb/fixtures";
import { fleetTypeSettings, frameElement, machine, press, seedScene, type } from "@sb/fixtures/agentsArea";
import type { AgentId } from "@/ipc/pty";
import { canvasStore } from "@/canvas/canvasStore";
import { GroupMenu } from "./GroupMenu";

const TRIGGER = '[aria-label="Group menu"]';

const world = (more: Fixtures = {}, missing: AgentId[] = []) => {
  const base = machine(missing);
  return withFixtures({
    agents: EXAMPLE_AGENTS,
    groups: EXAMPLE_GROUPS,
    projects: exampleProjects(),
    ...more,
    ipc: { ...base.ipc, ...more.ipc },
    apply: async () => {
      base.apply();
      await more.apply?.();
    },
  });
};

/** The group's frame as the canvas holds it, with another speciality or set of names. */
const groupOf = (patch: { speciality?: string; pantheon?: string; name?: string }) => () =>
  canvasStore.setState((s) => ({
    frames: s.frames.map((f) =>
      f.id === EXAMPLE_GROUPS[0].id && f.group ? { ...f, name: patch.name ?? f.name, group: { ...f.group, ...patch } } : f,
    ),
  }));

const meta = {
  title: "Agents/GroupMenu",
  component: GroupMenu,
  args: { groupId: EXAMPLE_GROUPS[0].id },
  render: (args) => (
    <div className="h-[640px]">
      <GroupMenu {...args} />
    </div>
  ),
  parameters: { docs: { story: { height: "640px", autoplay: true } }, ...world() },
} satisfies Meta<typeof GroupMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Closed: the ⌄ beside a group's name. */
export const Closed: Story = {};

/** The menu of a group. */
export const Open: Story = { play: async () => press(TRIGGER) };

/** "Add an agent": the CLIs found on this machine. */
export const AddAgent: Story = {
  play: async () => {
    await press(TRIGGER);
    await type('[role="menuitem"][aria-haspopup="menu"]', "{ArrowRight}");
  },
};

/** "Arrange": the seven layouts. */
export const Arrange: Story = {
  play: async () => {
    await press(TRIGGER);
    await type('[role="menu"] [role="menuitem"][aria-haspopup="menu"]:nth-of-type(2)', "{ArrowRight}");
  },
};

/** A speciality set: said on its row. */
export const WithSpeciality: Story = {
  parameters: world({ apply: groupOf({ speciality: "Session cookies and sign-in errors" }) }),
  play: async () => press(TRIGGER),
};

/** The repo has fleet types: "Link a Fleet" lists them. */
export const FleetTypes: Story = {
  parameters: world({ settings: fleetTypeSettings() }),
  play: async () => {
    await press(TRIGGER);
    await type('[role="menuitem"][aria-haspopup="menu"][data-state]:has(.lucide-network)', "{ArrowRight}");
  },
};

/** No CLI that runs a Fleet: "Link a Fleet" is greyed and says what it needs. */
export const NoFleetCli: Story = {
  parameters: world({}, ["claude", "codex"]),
  play: async () => press(TRIGGER),
};

/** A group of groups: only its name, Arrange, Ungroup and what acts on its groups' agents. */
export const GroupOfGroups: Story = {
  args: { groupId: "g-nest" },
  parameters: world({
    apply: () => {
      seedScene([
        frameElement("g-nest", "Sign-in", 0, 0, { holds: [EXAMPLE_GROUPS[0].id, EXAMPLE_GROUPS[1].id] }),
        frameElement(EXAMPLE_GROUPS[0].id, EXAMPLE_GROUPS[0].name, 20, 40, { nest: "g-nest" }),
        frameElement(EXAMPLE_GROUPS[1].id, EXAMPLE_GROUPS[1].name, 900, 40, { nest: "g-nest" }),
      ]);
      // The frames the canvas derives from them: what the menu's commands look the group up in.
      canvasStore.setState((s) => ({
        frames: [...s.frames, { ...s.frames[0], id: "g-nest", name: "Sign-in", memberIds: [], nest: true }],
      }));
    },
  }),
  play: async () => press(TRIGGER),
};
