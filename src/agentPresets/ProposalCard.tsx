import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AGENTS } from "@/agents/catalog";
import { canvasMessages } from "@/canvas/messages";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { modelLabel } from "@/mission/router";
import { agentPresetsMessages } from "./messages";
import { proposalDiff, type DiffRow, type ValueField } from "./proposalDiff";
import { decideProposal } from "./proposalNews";
import { proposedPreset, useProposals, type PresetProposal } from "./proposals";
import { presetErrorText } from "./save";
import { agentPresetsStore, PresetError, useAgentPresets } from "./store";
import type { AgentPreset, CarriedMcpServer } from "./types";

/**
 * The proposals agents made for this repo's presets (create_preset, update_preset: `./proposals.ts`), one card each, in
 * a tab of their own of Settings › Agent presets, shown while there is any: over the list and the editor, capped at
 * 45% of the section, two long ones hid the second card and its Apply and squeezed the editor. Each card shows what Apply would save, field by
 * field, against the preset as it stands now (re-drawn when it changes), and the agent's reason and sources, which
 * are its words, shown as text. Only the user answers: Apply saves the preset, nothing else (nothing is installed);
 * Decline drops it. `focusId`: the card the toast's Review asked for, brought into view and focused once.
 */
export function PresetProposals({ projectId, focusId, onFocused }: { projectId: string; focusId: string | null; onFocused: () => void }) {
  const t = useMessages(agentPresetsMessages).proposals;
  const proposals = useProposals(projectId);
  if (proposals.length === 0) return null;
  return (
    <section aria-label={t.region} data-preset-proposals className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 py-4">
      {proposals.map((proposal) => (
        <ProposalCard key={proposal.id} proposal={proposal} focus={proposal.id === focusId} onFocused={onFocused} />
      ))}
    </section>
  );
}

/** What Apply would save, or why it cannot (the preset gone, a name taken since): read from the store as it stands. */
function readProposal(proposal: PresetProposal): { current?: AgentPreset; proposed: AgentPreset } | { problem: string; gone: boolean } {
  try {
    const proposed = proposedPreset(proposal);
    const current = proposal.kind === "update" ? agentPresetsStore.getState().get(proposal.projectId, proposal.presetId ?? "") : undefined;
    return { current, proposed };
  } catch (error) {
    if (!(error instanceof PresetError)) throw error;
    const gone = error.code === "notFound";
    return { problem: gone ? "" : presetErrorText(error), gone };
  }
}

function ProposalCard({ proposal, focus, onFocused }: { proposal: PresetProposal; focus: boolean; onFocused: () => void }) {
  const t = useMessages(agentPresetsMessages).proposals;
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  // Re-read at each change of the presets: the card shows what Apply would save now.
  useAgentPresets((s) => s.version);
  const read = readProposal(proposal);
  const rows = "proposed" in read ? proposalDiff(read.current, read.proposed) : [];
  const title = proposal.kind === "create" ? t.titleCreate(proposal.agentName, proposal.presetName) : t.titleUpdate(proposal.agentName, proposal.presetName);

  useEffect(() => {
    if (!focus) return;
    // Not returned: Chrome's scrollIntoView may answer a Promise, which an effect must not return.
    heading.current?.scrollIntoView({ block: "nearest" });
    heading.current?.focus();
    onFocused();
  }, [focus, onFocused]);

  const decide = async (answer: "apply" | "decline") => {
    setBusy(true);
    try {
      await decideProposal(proposal.id, answer);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article aria-labelledby={titleId} data-proposal={proposal.id} className="flex flex-col gap-3 rounded-md border border-dp-line bg-dp-card p-3">
      <h4 id={titleId} ref={heading} tabIndex={-1} className="text-(length:--text-ui) leading-5 font-medium text-dp-text focus-visible:outline-none">
        {title}
      </h4>
      {"problem" in read ? (
        <p data-proposal-problem className="flex items-start gap-1.5 text-xs text-dp-text-2">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-dp-wait" />
          {read.gone ? t.gone : read.problem}
        </p>
      ) : rows.length === 0 ? (
        <p data-proposal-nothing className="text-xs text-dp-text-2">
          {t.nothingLeft}
        </p>
      ) : (
        <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-2">
          {rows.map((row) => (
            <Row key={row.field} row={row} create={proposal.kind === "create"} />
          ))}
        </dl>
      )}
      <div className="flex flex-col gap-1">
        <p className="dp-label">{t.why(proposal.agentName)}</p>
        <p data-proposal-reason className="text-xs leading-5 whitespace-pre-wrap text-dp-text-2">
          {proposal.reason}
        </p>
      </div>
      {proposal.sources.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="dp-label">{t.sources}</p>
          <ul className="flex flex-col gap-0.5">
            {proposal.sources.map((url) => (
              <li key={url} className="min-w-0">
                <button
                  type="button"
                  onClick={() => void openUrl(url).catch(() => undefined)}
                  className="max-w-full truncate rounded-sm text-left font-mono text-xs text-dp-accent-ink underline underline-offset-2 hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none"
                  title={url}
                >
                  {url}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={busy || !("proposed" in read) || rows.length === 0} onClick={() => void decide("apply")} data-proposal-apply>
          {busy ? t.applying : t.apply}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void decide("decline")} data-proposal-decline>
          {t.decline}
        </Button>
        <span className="text-xs text-dp-text-3">{t.nothingInstalled}</span>
      </div>
    </article>
  );
}

/** One field of the proposal: its name, then what it is now and what it would be (a new preset: what it would be). */
function Row({ row, create }: { row: DiffRow; create: boolean }) {
  const t = useMessages(agentPresetsMessages).proposals;
  const efforts = useMessages(canvasMessages).selection.efforts as Readonly<Record<string, string>>;
  const label = row.field === "carried" ? t.field.carried : t.field[row.field];
  let value: ReactNode;
  if (row.field === "skills" || row.field === "plugins" || row.field === "mcpServers" || row.field === "subagents") {
    value = (
      <span className="flex flex-col gap-0.5">
        {row.added.length > 0 && <Names words={create ? null : t.added} names={row.added} />}
        {row.removed.length > 0 && <Names words={t.removed} names={row.removed} struck />}
      </span>
    );
  } else if (row.field === "carried") {
    value = (
      <span className="flex flex-col gap-1.5">
        {row.added.map((server) => (
          <Server key={`+${server.name}`} server={server} words={create ? null : t.added} />
        ))}
        {row.removed.map((server) => (
          <Server key={`-${server.name}`} server={server} words={t.removed} struck />
        ))}
      </span>
    );
  } else if (row.field === "instructions") {
    value = (
      <span className="flex flex-col gap-1.5">
        {!create && <Text words={t.now} text={row.now} />}
        <Text words={create ? null : t.proposed} text={row.proposed} />
      </span>
    );
  } else {
    const change = row as Extract<DiffRow, { field: ValueField }>;
    const shown = (v: string | null) => {
      if (row.field === "agent") return v ? (AGENTS[v as AgentPreset["agent"]]?.label ?? v) : t.none;
      if (row.field === "model") return v ? modelLabel(v) : t.router;
      if (row.field === "effort") return v ? (efforts[v] ?? v) : t.cliOwn;
      if (row.field === "permission") return v ? (t.permissionWord[v] ?? v) : t.inherits;
      return v ?? t.none;
    };
    value = (
      <span className="flex flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-1.5">
          {!create && (
            <>
              <span className="text-dp-text-3 line-through">{shown(change.now)}</span>
              <span aria-hidden className="text-dp-text-3">
                →
              </span>
              <span className="sr-only">{t.proposed}</span>
            </>
          )}
          <span className="text-dp-text">{shown(change.proposed)}</span>
        </span>
        {change.looser && (
          <span data-proposal-looser className="flex items-center gap-1 text-xs text-dp-text-2">
            <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-wait" />
            {t.looser}
          </span>
        )}
      </span>
    );
  }
  return (
    <>
      <dt className="text-(length:--text-ui) leading-5 text-dp-text-2">{label}</dt>
      <dd data-proposal-row={row.field} className="min-w-0 text-(length:--text-ui) leading-5 break-words">
        {value}
      </dd>
    </>
  );
}

function Names({ words, names, struck = false }: { words: string | null; names: readonly string[]; struck?: boolean }) {
  return (
    <span className="text-xs leading-5 text-dp-text-2">
      {words && <span>{words}: </span>}
      <span className={struck ? "font-mono text-dp-text-3 line-through" : "font-mono text-dp-text"}>{names.join(", ")}</span>
    </span>
  );
}

/** A carried server, word for word: its name, the command line it runs, its env as set. */
function Server({ server, words, struck = false }: { server: CarriedMcpServer; words: string | null; struck?: boolean }) {
  const t = useMessages(agentPresetsMessages).proposals;
  const env = Object.entries(server.env);
  return (
    <span data-proposal-server={server.name} className="flex flex-col text-xs leading-5 text-dp-text-2">
      <span>
        {words && <span>{words}: </span>}
        <span className={struck ? "font-mono text-dp-text-3 line-through" : "font-mono text-dp-text"}>{server.name}</span>
      </span>
      {!struck && (
        <>
          <span>
            {t.runs}: <code className="font-mono break-all text-dp-text">{[server.command, ...server.args].join(" ")}</code>
          </span>
          {env.length > 0 && (
            <span>
              {t.env}: <code className="font-mono break-all text-dp-text">{env.map(([k, v]) => `${k}=${v}`).join(" ")}</code>
            </span>
          )}
        </>
      )}
    </span>
  );
}

function Text({ words, text }: { words: string | null; text: string }) {
  const t = useMessages(agentPresetsMessages).proposals;
  return (
    <span className="flex flex-col gap-0.5">
      {words && <span className="text-xs text-dp-text-3">{words}</span>}
      <pre className="max-h-32 overflow-auto rounded-sm border border-dp-line bg-dp-field p-2 font-mono text-xs leading-5 whitespace-pre-wrap text-dp-text">{text.trim() ? text : t.none}</pre>
    </span>
  );
}
