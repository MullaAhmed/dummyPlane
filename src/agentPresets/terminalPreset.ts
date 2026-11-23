import { useEffect, useState } from "react";
import type { ExtensionBaseline } from "@/canvas/ExtensionList";
import type { TerminalPayload } from "@/nodes/types";
import { presetApplies, presetAsExtras } from "./fingerprint";
import { projectOfNode } from "./launch";
import { agentPresetsStore, useAgentPresets } from "./store";
import type { AgentPreset } from "./types";

/**
 * What a terminal's edit panel reads of the preset it started from: the lists' baseline (`presetBaseline`) and the
 * preset's line under Next launch. Nothing is saved from a terminal: the preset is only read here.
 */

/** A preset as the edit panel's lists read it: what is on before the terminal's own switches, its subagents included. */
export const presetBaseline = (preset: AgentPreset): ExtensionBaseline => ({ extras: presetAsExtras(preset), subagents: preset.subagents });

export interface TerminalPreset {
  /** The preset it names, once its project's presets are read. */
  preset?: AgentPreset;
  /** It names a preset its project no longer has. */
  deleted: boolean;
}

const NONE: TerminalPreset = { deleted: false };

/**
 * The preset a terminal starts from, read from its project's presets (loaded here when they are not yet), and kept
 * up to date as the preset is edited or deleted. None for a terminal no preset applies to (`presetApplies`).
 */
export function useTerminalPreset(nodeId: string, session: TerminalPayload | undefined): TerminalPreset {
  const presetId = session && presetApplies(session) ? session.presetId : undefined;
  const [projectId, setProjectId] = useState<{ nodeId: string; projectId: string | null } | null>(null);
  useEffect(() => {
    if (!presetId) return;
    let live = true;
    void projectOfNode(nodeId).then((found) => {
      if (!live) return;
      setProjectId({ nodeId, projectId: found });
      if (found) void agentPresetsStore.getState().load(found);
    });
    return () => {
      live = false;
    };
  }, [nodeId, presetId]);
  const project = projectId?.nodeId === nodeId ? projectId.projectId : null;
  const preset = useAgentPresets((s) => (presetId && project ? s.byProject[project]?.presets.find((p) => p.id === presetId) : undefined));
  const deleted = useAgentPresets((s) => Boolean(presetId && (s.deleted[presetId] || (project && s.status[project] === "ready" && !s.byProject[project]?.presets.some((p) => p.id === presetId)))));
  if (!presetId) return NONE;
  return preset ? { preset, deleted: false } : { deleted };
}
