import type { Meta, StoryObj } from "@storybook/react-vite";
import { PROJECT_ID, exampleProjects, withFixtures } from "@sb/fixtures";
import { examplePlugins, inCard, pluginsIpc } from "@sb/fixtures/settings";
import { Button } from "@/components/ui/button";
import { BringsCard, Fact, Facts, Head, InstallLine, Part, PlaceSwitch, Problem, SourceText, Spinner } from "./parts";
import { usePlugins } from "./pluginsStore";

const WHERE = { cli: "claude", projectId: PROJECT_ID } as const;

const meta = {
  title: "Plugins/Parts",
  component: BringsCard,
  args: { brings: examplePlugins().plugins[0].brings },
  decorators: [inCard(720)],
  parameters: withFixtures({ projects: exampleProjects(), ipc: pluginsIpc() }),
} satisfies Meta<typeof BringsCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** What a plugin brings, by kind. */
export const Brings: Story = {};

/** A plugin that brings nothing. */
export const BringsNothing: Story = { args: { brings: [] } };

/** A page's head, a part's heading and its facts, a source. */
export const HeadAndFacts: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <Head title="design-kit" aside={<span className="font-mono text-xs text-dp-text-3">2.4.0</span>}>
        <Button variant="outline" size="sm">
          <Spinner />
          Updating
        </Button>
      </Head>
      <Part label="Comes from">
        <Facts>
          <Fact label="Marketplace">example-plugins</Fact>
          <Fact label="Source">
            <SourceText name="design-kit" source="https://github.com/example/design-kit" />
          </Fact>
          <Fact label="Local source">
            <SourceText name="tiny-theme" source="./plugins/tiny-theme" />
          </Fact>
        </Facts>
      </Part>
    </div>
  ),
};

/** A switch per place: on, off, pending, disabled. */
export const PlaceSwitches: Story = {
  render: () => (
    <div className="flex flex-col divide-y divide-dp-line rounded-lg border border-dp-line">
      <PlaceSwitch label="This project" hint="Set for this project." on pending={false} disabled={false} onChange={() => {}} />
      <PlaceSwitch label="Every project" hint="On everywhere it is not set otherwise." on={false} pending={false} disabled={false} onChange={() => {}} />
      <PlaceSwitch label="This project" hint="Turning on." on pending disabled={false} onChange={() => {}} />
      <PlaceSwitch label="Every project" hint="Waiting for another change." on={false} pending={false} disabled onChange={() => {}} />
    </div>
  ),
};

/** Install, with where it goes. */
export const Install: Story = { render: () => <InstallLine targets={[{ where: WHERE, id: "release-bot@example-plugins" }]} name="release-bot" /> };

/** With no project, only everywhere. */
export const InstallEverywhere: Story = { render: () => <InstallLine targets={[{ where: { cli: "codex", projectId: null }, id: "release-bot@example-plugins" }]} name="release-bot" /> };

/** A failure said on the page. */
export const Failure: Story = {
  render: () => <Problem where={WHERE} subject="release-bot@example-plugins" />,
  parameters: withFixtures({
    apply: () =>
      usePlugins.setState({ problem: { claude: { action: { do: "install", id: "release-bot@example-plugins", place: "everywhere" }, result: { status: "failed", reason: "access", message: "Permission denied on the plugins folder." } } } }),
  }),
};
