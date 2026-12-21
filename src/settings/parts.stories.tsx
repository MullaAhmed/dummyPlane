import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bot, Inbox, Plus, Settings } from "lucide-react";
import { MARK } from "@/agentPresets/Marks";
import { PanelTabsContent } from "@/components/PanelTabs";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { LONG_TEXT } from "@sb/fixtures";
import { inCard } from "@sb/fixtures/settings";
import { ButtonRow, EmptyPane, GroupBlock, InlinePick, ListRow, SECTION_TAB_PANEL, SectionHeader, SectionTabs, SectionTitle, SettingRow, SettingsGroup, ToggleRow } from "./parts";

const meta = {
  title: "Settings/Parts",
  component: SettingsGroup,
  args: { children: null },
  decorators: [inCard(720)],
} satisfies Meta<typeof SettingsGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A section's name, and the header the page draws over every section, with its line. */
export const SectionHeaders: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <SectionTitle>General</SectionTitle>
      <SectionHeader title="Agents" description="What a launch starts, how sub-agents run, and the model router." />
      <SectionHeader title="Plugins" />
    </div>
  ),
};

function Tabs() {
  const [tab, setTab] = useState<"types" | "templates">("types");
  return (
    <div className="flex h-56 flex-col">
      <SectionTabs
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: "types", label: "Types", count: 3 },
          { value: "templates", label: "Templates", count: 5 },
        ]}
        aside={
          <InlinePick
            label="Fleet runs on"
            hint="The CLI every Fleet uses."
            control={({ id, describedBy }) => <Choice id={id} describedBy={describedBy} />}
          />
        }
      >
        <PanelTabsContent value="types" className={SECTION_TAB_PANEL}>
          <p className="p-6 text-(length:--text-ui) text-dp-text">The types' panel.</p>
        </PanelTabsContent>
        <PanelTabsContent value="templates" className={SECTION_TAB_PANEL}>
          <p className="p-6 text-(length:--text-ui) text-dp-text">The templates' panel.</p>
        </PanelTabsContent>
      </SectionTabs>
    </div>
  );
}

function Choice({ id, describedBy }: { id?: string; describedBy?: string }) {
  return (
    <Select value="claude" onValueChange={() => {}}>
      <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="claude">Claude Code</SelectItem>
        <SelectItem value="codex">Codex</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** A section's tabs with counts and its one choice at the right of the same row. */
export const SectionTabsWithAside: Story = { render: () => <Tabs /> };

/** Rows in groups: on and off, a choice, a button, a long name and hint, and a text block. */
export const Groups: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      <SettingsGroup label="Alerts">
        <ToggleRow label="Native notifications" hint="The system's own, when an agent asks." checked onCheckedChange={() => {}} />
        <ToggleRow label="Follow the agent that waits" checked={false} onCheckedChange={() => {}} />
        <ToggleRow label={LONG_TEXT} hint={LONG_TEXT} checked onCheckedChange={() => {}} />
      </SettingsGroup>
      <SettingsGroup label="Launch">
        <SettingRow label="Default agent" hint="What a new terminal starts." control={({ id, describedBy }) => <Choice id={id} describedBy={describedBy} />} />
        <SettingRow
          stacked
          label="Reports folder"
          hint="Stacked: the control under the name, as wide as the row."
          control={({ id }) => <input id={id} defaultValue="docs/reports/{mission}" className="h-8 w-full rounded-md border border-dp-line bg-dp-field px-2 text-(length:--text-ui)" />}
        />
        <GroupBlock>
          <p className="text-(length:--text-ui) text-dp-text-2">A block that is no row: a line of text over a choice.</p>
        </GroupBlock>
        <ButtonRow>
          <Button variant="outline" size="sm">
            Troubleshoot
          </Button>
          <Button variant="outline" size="sm">
            Open logs
          </Button>
        </ButtonRow>
      </SettingsGroup>
      <ToggleRow label="A row alone, outside any group" hint="It keeps its own edge." checked={false} onCheckedChange={() => {}} />
    </div>
  ),
};

/** A pane with nothing made yet: the mark, what is missing, and the ways to make the first. */
export const EmptyPaneWithActions: Story = {
  render: () => (
    <div className="flex h-80 flex-col">
      <EmptyPane
        icon={Inbox}
        title="No suggestions yet"
        actions={
          <Button size="sm" variant="outline">
            <Plus data-icon="inline-start" />
            Make one
          </Button>
        }
      >
        Agents propose changes to this project's setup here, for you to accept or dismiss.
      </EmptyPane>
    </div>
  ),
};

/** The list row beside every section: names alone, two lines with marks, chosen, long names cut. */
export const ListRows: Story = {
  render: () => (
    <div className="flex w-64 flex-col gap-0.5">
      <ListRow chosen icon={Settings} name="General" />
      <ListRow chosen={false} icon={Bot} name="Agents" />
      <ListRow chosen={false} name="Design reviewer" summary="Router · 2 skills · 1 plugin" />
      <ListRow chosen name="Docs checker" summary="Codex · GPT-6-Sol" nameAside={<span className={cn("shrink-0", MARK)}>Changed</span>} />
      <ListRow chosen={false} name={LONG_TEXT} summary={LONG_TEXT} nameAside={<span className={cn("shrink-0", MARK)}>Built in</span>} />
    </div>
  ),
};
