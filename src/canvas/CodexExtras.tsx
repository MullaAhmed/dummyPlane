import { useEffect, useState } from "react";
import { InlineProblem } from "@/components/InlineProblem";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import type { AgentId } from "@/ipc/pty";
import { EXTRA_KINDS, subagentExtras, type ExtraItem, type ExtraKind, type InstalledExtras, type SubagentExtras } from "@/ipc/subagentExtras";
import { errorText } from "@/lib/format";
import { nodesStore, sessionOf, updateSession, useNodes } from "@/store/nodes";
import { ExtensionListView, Note } from "./ExtensionList";
import { canvasMessages } from "./messages";
import { keepCanvasFocus } from "./PanelAction";

/**
 * The skills, plugins and MCP servers a Codex terminal loads, each on or off for it alone, from what Codex finds in its
 * folder (`subagent_extras`, the listing a spawner's pick is checked against). The choice is the terminal's own pick
 * (`extras`), read at each launch as a sub-agent's is: a kind never touched follows Codex's own settings, a kind switched
 * holds the names left on. The panel's kinds are Claude's (`mcp`, not `mcpServers`). A terminal that started from a
 * preset has the preset's lists under its own (`base`): what the preset names is on, the rest off, until the terminal
 * picks a kind itself, which then holds the names it left on.
 */
export type CodexKind = "skills" | "plugins" | "mcp";
export const CODEX_KINDS: readonly CodexKind[] = ["skills", "plugins", "mcp"];

const EXTRA_OF: Record<CodexKind, ExtraKind> = { skills: "skills", plugins: "plugins", mcp: "mcpServers" };

export type Listing = { state: "loading" } | { state: "ready"; installed: InstalledExtras } | { state: "error"; message: string };

/** What `agent` finds in `cwd`, read once `wanted` and again when the folder changes. */
export function useInstalledExtras(agent: AgentId, cwd: string, wanted: boolean): { listing: Listing; retry: () => void } {
  const [read, setRead] = useState<{ token: string; listing: Listing } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const token = `${agent}\n${cwd}\n${attempt}`;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    subagentExtras(agent, cwd).then(
      (installed) => live && setRead({ token, listing: { state: "ready", installed } }),
      (error: unknown) => live && setRead({ token, listing: { state: "error", message: errorText(error) } }),
    );
    return () => {
      live = false;
    };
  }, [wanted, token, agent, cwd]);
  return { listing: wanted && read?.token === token ? read.listing : { state: "loading" }, retry: () => setAttempt((n) => n + 1) };
}

/** A listed item as the list's rows take it. */
export const rowOf = (item: ExtraItem): ExtensionItem => ({
  id: item.name,
  name: item.name,
  description: item.description,
  source: item.locked === "own" ? "app" : item.plugin ? "plugin" : "user",
  enabled: item.on,
  ...(item.locked === "own" ? { fixed: "own" as const } : item.locked === "plugin" ? { fixed: "plugin" as const } : {}),
  ...(item.plugin ? { plugin: item.plugin } : {}),
});

export function CodexExtensionList({ nodeId, kind, listing, onRetry, base }: { nodeId: string; kind: CodexKind; listing: Listing; onRetry: () => void; base?: SubagentExtras }) {
  const t = useMessages(canvasMessages);
  const s = t.selection;
  const extra = EXTRA_OF[kind];
  const own = useNodes((state) => sessionOf(state.nodes[nodeId])?.extras?.[extra]);
  const fromPreset = base?.[extra];
  const picked = own ?? fromPreset;
  if (listing.state === "loading") return <Note>{t.loading}</Note>;
  if (listing.state === "error") {
    return <InlineProblem place="row" title={s.listFailed} next={s.listNext} error={listing.message} action={{ label: s.retry, onClick: onRetry, onMouseDown: keepCanvasFocus }} />;
  }
  const listed = listing.installed[extra];
  if (listed.length === 0) return <Note>{s.cliNoExtras(s.kinds[kind])}</Note>;
  const byName = new Map(listed.map((item) => [item.name, item]));
  /** Left on now: the pick, else what Codex leaves on by itself. A locked item follows its own rule, never the pick. */
  const isOn = (item: ExtraItem) => (item.locked ? item.on || item.locked === "own" : picked ? picked.includes(item.name) : item.on);
  const store = (names: string[]) => updateSession(nodeId, { extras: { ...latest(nodeId), [extra]: names } });
  const switchable = (item: ExtraItem) => !item.locked;
  const namesOn = (change: (item: ExtraItem) => boolean) => listed.filter((item) => switchable(item) && change(item)).map((item) => item.name);
  return (
    <ExtensionListView
      kind={kind}
      items={listed.map(rowOf)}
      stateOf={(item) => {
        const entry = byName.get(item.id)!;
        return {
          on: isOn(entry),
          locked: !switchable(entry),
          why: entry.locked === "own" ? s.cliExtraOwn : entry.locked === "plugin" ? s.cliExtraPlugin : entry.locked ? s.cliExtraLocked : undefined,
          sourceHint: s.cliSourceHint,
        };
      }}
      onToggle={(item, on) => store(namesOn((entry) => (entry.name === item.id ? on : isOn(entry))))}
      onSwitchAll={(shown, on) => {
        const touched = new Set(shown.map((item) => item.id));
        store(namesOn((entry) => (touched.has(entry.name) ? on : isOn(entry))));
      }}
      onPress={keepCanvasFocus}
      note={<Note>{own ? s.cliExtrasPicked : fromPreset ? s.cliExtrasPreset : s.cliExtrasOwn}</Note>}
      after={
        <>
          {own && (
            <Button type="button" variant="ghost" size="xs" className="self-start" onMouseDown={keepCanvasFocus} onClick={() => forget(nodeId, extra)}>
              {s.cliExtrasReset}
            </Button>
          )}
          <p className="py-1 text-xs leading-4 text-dp-text-2">{s.cliExtrasNextLaunch}</p>
        </>
      }
    />
  );
}

/** The pick as it is stored now, not as this render saw it: two quick switches both count. */
function latest(nodeId: string): SubagentExtras {
  return sessionOf(nodesStore.getState().nodes[nodeId])?.extras ?? {};
}

/** A kind back to Codex's own settings: its pick dropped, and the others kept. */
function forget(nodeId: string, kind: ExtraKind) {
  const rest = Object.fromEntries(EXTRA_KINDS.filter((k) => k !== kind && latest(nodeId)[k] !== undefined).map((k) => [k, latest(nodeId)[k]])) as SubagentExtras;
  updateSession(nodeId, { extras: Object.keys(rest).length ? rest : undefined });
}
