import { useEffect, useId } from "react";
import { toast } from "sonner";
import { accountsMessages } from "@/accounts/messages";
import { openAccounts } from "@/accounts/store";
import { agentsStore, isAvailable, useAgents } from "@/agents/agentsStore";
import { isAgentCli } from "@/agents/capabilities";
import { AGENTS } from "@/agents/catalog";
import { setDefaultChoice, takesDefault, useDefaultAgent, type DefaultChoice } from "@/agents/defaultAgent";
import { linkGemini, refreshGeminiExtension, useGeminiExtension } from "@/agents/geminiExtension";
import { geminiExtensionMessages } from "@/agents/geminiExtensionMessages";
import { restoreLadder, setOwnLadder, useModelRouter } from "@/app/modelRouterSetting";
import { setCodexGuardSetting, useSubagentSettings } from "@/app/subagentSettings";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMessages } from "@/i18n";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { isWindows } from "@/lib/platform";
import { hasOwnLadder, MAPPED_CLIS, type MappedCli } from "@/mission/router";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { modelProxyMessages } from "@/modelProxy/messages";
import { refreshSignedIn, servesTool, useModelProxy } from "@/modelProxy/store";
import { shellMessages } from "@/shell/messages";
import { settingsMessages } from "../messages";
import { LadderRows } from "../ModelLevels";
import { MoreAbout } from "../MoreAbout";
import { FoldedGroup, GROUP_HEADING, GroupBlock, SETTING_HINT, SettingRow, ToggleRow } from "../parts";
import { FleetAgentRow } from "./FleetAgentRow";
import { ToolRow } from "./ToolRow";

/** The tools of the catalog that are AI CLIs, a row each. */
const TOOLS = AGENT_IDS.filter(isAgentCli);
const isMapped = (agent: AgentId): agent is MappedCli => (MAPPED_CLIS as readonly string[]).includes(agent);

/**
 * Agents › Advanced, folded: which tool runs, and what is one tool's alone. A person sets dummyPlane up once
 * (docs/design/one-setup.md); this is where the tools under it show.
 */
export function AdvancedGroup() {
  const s = useMessages(settingsMessages);
  const heading = useId();
  const defaultChoice = useDefaultAgent((state) => state.choice);
  const agents = useAgents((state) => state.agents);
  const known = useAgents((state) => state.loaded);
  // Which CLIs are on this PC greys the others: looked for once, if nothing has yet (nothing is greyed before it knows).
  useEffect(() => {
    if (!agentsStore.getState().loaded) void agentsStore.getState().load().catch(() => undefined);
    refreshSignedIn().catch((error: unknown) => console.warn("the tools' sign-ins were not read", error));
  }, []);
  return (
    <FoldedGroup label={s.groups.advanced} data-advanced="">
      {/* One part of the group: the choice and, under it with no rule between, where the default preset is set. */}
      <div>
        <SettingRow
          data-setting="default-agent"
          label={s.defaultAgent}
          hint={s.hints.defaultAgent}
          control={({ id, describedBy }) => (
            <Select value={defaultChoice} onValueChange={(value) => void setDefaultChoice(value as DefaultChoice)}>
              <SelectTrigger id={id} size="sm" aria-describedby={describedBy} className="w-auto max-w-56 min-w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="last">{s.defaultLast}</SelectItem>
                {/* A CLI that is not on this PC stays listed, greyed by its ink, and says why on its row. */}
                {AGENT_IDS.filter(takesDefault).map((id) => {
                  const found = !known || isAvailable(agents, id);
                  return (
                    <SelectItem key={id} value={id} disabled={!found} className="data-disabled:text-dp-text-3 data-disabled:opacity-100">
                      {AGENTS[id].label}
                      {!found && <span className="ml-2 text-xs"> · {s.defaultNotInstalled}</span>}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          )}
        />
        {/* Where people look first for "what does a new terminal start with" (NAV-02): the repo's presets answer it too. */}
        <p data-setting="default-preset-pointer" className={`${SETTING_HINT} pb-3`}>
          {s.presetsPointer}{" "}
          <button
            type="button"
            onClick={() => openLibrary("presets")}
            className="rounded-sm text-dp-accent-ink underline underline-offset-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
          >
            {s.presetsPointerLink}
          </button>
        </p>
      </div>
      <FleetAgentRow />
      <GroupBlock>
        <h5 id={heading} className={GROUP_HEADING}>
          {s.tools.heading}
        </h5>
        <ul aria-labelledby={heading} className="mt-1 flex flex-col divide-y divide-dp-line">
          {TOOLS.map((id) => (
            <Tool key={id} agent={id} installed={known ? isAvailable(agents, id) : null} />
          ))}
        </ul>
      </GroupBlock>
    </FoldedGroup>
  );
}

function Tool({ agent, installed }: { agent: AgentId; installed: boolean | null }) {
  const accounts = useMessages(accountsMessages);
  const p = useMessages(modelProxyMessages);
  const own = useModelRouter((state) => hasOwnLadder(agent, state.levels));
  const signedIn = useModelProxy((state) => state.signedIn[agent]);
  const served = useModelProxy((state) => servesTool(state.proxy, agent));
  // A tool that is not here has models to show only while it still holds its own.
  const models = isMapped(agent) && (installed !== false || own) ? <Models key="models" cli={agent} own={own} /> : null;
  const alone = [agent === "codex" && isWindows() ? <CodexGuard key="guard" /> : null, agent === "gemini" && installed ? <GeminiTools key="gemini" /> : null, models].filter(Boolean);
  return (
    <ToolRow
      agent={agent}
      installed={installed}
      signedIn={installed ? signedIn : null}
      proxy={installed && served !== null ? (served ? p.through : p.notThrough) : undefined}
      action={
        agent === "claude" ? (
          <Button type="button" variant="outline" size="sm" onClick={openAccounts}>
            {accounts.title}
          </Button>
        ) : undefined
      }
    >
      {alone.length > 0 ? alone : undefined}
    </ToolRow>
  );
}

/** Rust adds the check on Windows alone (`codex_guard_hooks`): elsewhere the switch would do nothing. */
function CodexGuard() {
  const t = useMessages(shellMessages).settings;
  const s = useMessages(settingsMessages);
  const on = useSubagentSettings((state) => state.codexGuard);
  return <ToggleRow data-setting="codex-guard" label={t.codexGuard} hint={<MoreAbout line={s.codexGuard.front} more={s.codexGuard.more} paragraphs={s.codexGuard.rules.split("\n\n")} />} checked={on} onCheckedChange={(next) => void setCodexGuardSetting(next)} />;
}

/** Gemini's extension: whether dummyPlane's tools are linked, read once. */
function GeminiTools() {
  const t = useMessages(geminiExtensionMessages);
  const linked = useGeminiExtension((state) => state.linked);
  useEffect(() => {
    void refreshGeminiExtension();
  }, []);
  return (
    <SettingRow
      data-setting="gemini-extension"
      label={t.rowLabel(AGENTS.gemini.label)}
      hint={t.rowHint(AGENTS.gemini.label)}
      control={() =>
        linked ? (
          <span className="text-(length:--text-ui) text-dp-text-2">{t.rowLinked}</span>
        ) : (
          <Button size="sm" variant="outline" onClick={() => void linkGemini()}>
            {t.rowLink}
          </Button>
        )
      }
    />
  );
}

/** Whether the tool follows the shared models or has its own, and its own ones where it does. */
function Models({ cli, own }: { cli: MappedCli; own: boolean }) {
  const t = useMessages(settingsMessages).tools;
  const turn = async (on: boolean) => {
    const old = await setOwnLadder(cli, on);
    if (!on) toast.success(t.followsNow(AGENTS[cli].label), { action: { label: t.undo, onClick: () => void restoreLadder(cli, old) } });
  };
  return (
    <div data-tool-models={cli}>
      <ToggleRow label={t.ownModels} hint={own ? t.ownOn : t.ownOff} checked={own} onCheckedChange={(on) => void turn(on)} />
      {own && <LadderRows cli={cli} />}
    </div>
  );
}
