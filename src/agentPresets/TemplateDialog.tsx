import { TriangleAlert } from "lucide-react";
import { canvasMessages } from "@/canvas/messages";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMessages } from "@/i18n";
import { modelLabel } from "@/mission/router";
import { AccentButton, QuietButton } from "@/shell/buttons";
import { agentPresetsMessages } from "./messages";
import { missingText, presetCounts } from "./presetLists";
import { usePresetMissing } from "./presetMissing";
import type { AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

/** A template as a preset, to read what a launch of it would go without: never stored as it is. */
export function templatePreset(template: AgentPresetTemplate): AgentPreset {
  return {
    agent: "claude",
    model: null,
    effort: null,
    permission: null,
    skills: [],
    plugins: [],
    mcpServers: [],
    subagents: [],
    carriedMcpServers: [],
    instructions: "",
    ...template.preset,
    id: `template:${template.id}`,
  };
}

/**
 * What a template sets up and what this PC lacks of it, before it is added to the repo: "Add to this repo" makes it
 * an ordinary preset (`onAdd`); Cancel, or Escape, adds nothing. `onCloseAutoFocus` lets the caller keep the keyboard
 * where an add sent it (the dialog's own return goes to what opened it otherwise).
 */
export function TemplateDialog(props: {
  template: AgentPresetTemplate | null;
  cwd: string;
  onAdd: (template: AgentPresetTemplate) => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { template } = props;
  const t = useMessages(agentPresetsMessages);
  const sel = useMessages(canvasMessages).selection;
  const preset = template ? templatePreset(template) : undefined;
  const missing = usePresetMissing(props.cwd, preset);
  const m = t.templates;
  const lines = preset
    ? [
        preset.model && m.model(modelLabel(preset.model)),
        preset.effort && m.effort(sel.efforts[preset.effort]),
        ...presetCounts(preset, t.counts),
        preset.instructions.trim() && m.instructions,
      ].filter((line): line is string => Boolean(line))
    : [];
  return (
    <Dialog open={template !== null} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent data-template-dialog showCloseButton={false} onCloseAutoFocus={props.onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{template ? m.title(template.preset.name) : ""}</DialogTitle>
          <DialogDescription>{template?.description(t)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {lines.length > 0 && (
            <section className="flex flex-col gap-1">
              <h3 className="dp-label">{m.includes}</h3>
              <ul className="flex flex-col gap-0.5 text-(length:--text-ui) text-dp-text">
                {lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          )}
          <section data-template-missing className="flex flex-col gap-1" aria-live="polite">
            {missing === null ? (
              <p className="text-xs text-dp-text-3">{m.checking}</p>
            ) : missing.length === 0 ? (
              <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{m.allHere}</p>
            ) : (
              <>
                <p className="flex items-center gap-1 text-(length:--text-ui) leading-5 text-dp-text">
                  <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-dp-wait" />
                  {m.missingHere(missing.length)}
                </p>
                <ul className="flex flex-col gap-1">
                  {missing.map((item) => (
                    <li key={`${item.kind}:${item.name}`} data-missing-item={item.name} className="text-xs">
                      <span className="font-mono text-dp-text">{item.name}</span>
                      <span className="text-dp-text-2"> · {missingText(item, t.missing)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </DialogBody>
        <DialogFooter>
          <QuietButton onClick={props.onClose}>{t.cancel}</QuietButton>
          <AccentButton size="lg" onClick={() => template && props.onAdd(template)}>
            {m.add}
          </AccentButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
