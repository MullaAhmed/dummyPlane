import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowUp, ChevronDown, Loader2, Paperclip, Square } from "lucide-react";
import { takesEffort } from "@/agents/modelEfforts";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { readyToSend } from "@/engine/attachments";
import { useMessages } from "@/i18n";
import { useFileTaker } from "@/lib/fileTaker";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { modelLabel } from "@/mission/router";
import { useClaudeChoices, useProxyModels } from "@/modelProxy/models";
import { HintedButton } from "@/shell/buttons";
import { isPicture } from "@/engine/chatFiles";
import { useCommandMenu } from "./CommandMenu";
import { EffortChoice } from "./EffortChoice";
import { FileChips } from "./FileChips";
import { chatMessages } from "./messages";
import { ModeChoice } from "./ModeChoice";
import { RefLayer, useRefs } from "./RefText";
import type { ChatActions, ChatShown } from "./shown";

/** The most the field grows to before it scrolls: a few lines, the conversation keeps the room. */
const FIELD_MAX_PX = 160;

/** And in a low card, what is left of it beside the field's buttons, one line at least; with files, beside them too (`cqh`: ChatBody). */
const FIELD_ROOM = { alone: "max-h-[max(2.25rem,calc(100cqh-3.5rem))]", withFiles: "max-h-[max(2.25rem,calc(65cqh-3.5rem))]" };

/** How the field's words are laid out, shared with the chips behind them (`RefLayer`). */
const FIELD_TEXT = "px-3 pt-2 pb-1 text-(length:--text-ui) leading-5";

/** The field as tall as its words, up to its cap. */
function fitField(field: HTMLTextAreaElement) {
  field.style.height = "auto";
  const needed = field.scrollHeight;
  field.style.height = `${Math.min(needed, FIELD_MAX_PX)}px`;
  // A scrollbar only past the cap: under the canvas's zoom a fraction of a pixel would draw one below it.
  const room = parseFloat(getComputedStyle(field).maxHeight);
  field.style.overflowY = needed > Math.min(FIELD_MAX_PX, Number.isNaN(room) ? Infinity : room) ? "auto" : "hidden";
}

type Props = Pick<ChatShown, "name" | "phase" | "draft" | "files" | "elsewhere" | "model" | "effort" | "mode" | "nextMode" | "threadMode"> &
  Pick<ChatActions, "setDraft" | "send" | "attach" | "retryFile" | "removeFile" | "pasted" | "commands" | "findFiles" | "stop" | "setModel" | "setEffort" | "setMode" | "leave"> & {
    /** Its permissions are picked in the card's foot instead. */
    modeInFoot?: boolean;
    /** No field, no files and no Send: the model, its effort and the permissions alone (`ChatBody`'s `fieldFolded`). */
    folded?: boolean;
    /** Leave is asked for above: sending a message denies it, as the agent cannot wait for both. */
    denies: boolean;
    /** The engine can be reached: while it cannot, the words are kept and nothing is sent. */
    online: boolean;
    /** The engine starts: a message sent now waits for it in the conversation, its files with it, and goes by itself. */
    starting?: boolean;
    /** It did not start: the reason stands above, and the words are kept. */
    stopped?: boolean;
    fieldRef?: RefObject<HTMLTextAreaElement | null>;
  };

/**
 * The message field and what goes with it: the model, its effort, Stop while something works, Send. While the agent works Enter
 * sends behind that work and Ctrl+Enter hands the words to it; both are buttons too once something is written.
 */
export function ChatComposer(props: Props) {
  const { name, phase, draft, files, model, effort, mode, nextMode, threadMode, denies, online, starting = false, stopped = false, setDraft, send, attach, retryFile, removeFile, pasted: onPasted, stop, setModel, setEffort, setMode, leave, modeInFoot = false, folded = false, elsewhere = [] } = props;
  const { field: t, files: f } = useMessages(chatMessages);
  // Read again with the proxy's list, which says which of its models take an effort.
  useProxyModels((state) => state.list);
  const box = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const own = useRef<HTMLTextAreaElement>(null);
  const fieldRef = props.fieldRef ?? own;
  const works = phase === "running" || phase === "stopping";
  const sent = readyToSend(files);
  // While the engine starts no file can be up yet: it goes with its message.
  const waitsFor = "waitsFor" in sent && !(starting && sent.waitsFor === "uploading") ? f[sent.waitsFor] : null;
  const ready = (online || starting) && waitsFor === null && (draft.trim() !== "" || files.length > 0);

  const commands = useCommandMenu(fieldRef, draft, setDraft, online ? { commands: props.commands, files: props.findFiles } : {});
  const images = files.filter((file) => file.image).length;
  const addRefs = useRefs(fieldRef, images, setDraft);
  const attachHere = (added: readonly File[]) => {
    addRefs(added.filter(isPicture).length);
    attach(added);
  };
  // A file dropped anywhere on the chat is attached as a pasted one is (`@/canvas/fileDrop`).
  useFileTaker(box, { take: attachHere, refuses: online || starting ? null : f.away });

  useNativeKeyDown(fieldRef, (event) => {
    if (event.isComposing || commands.onKey(event)) return;
    if (event.key === "Escape") {
      fieldRef.current?.blur();
      leave?.();
    } else if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      // With Ctrl or Meta it hands the words to the work under way; with none, it is no send.
      const steers = event.ctrlKey || event.metaKey;
      if (ready && (!steers || phase === "running")) send(steers ? { steer: true } : undefined);
    }
  });

  useLayoutEffect(() => {
    if (fieldRef.current) fitField(fieldRef.current);
  }, [draft, fieldRef]);

  // And when its size changes (a card resized, a pane opened beside the chat view): its lines wrap anew or its room is
  // less, and a field that scrolls only past its cap would otherwise hide what no longer fits.
  useEffect(() => {
    const field = fieldRef.current;
    if (!field || typeof ResizeObserver === "undefined") return;
    let [width, height] = [field.clientWidth, field.clientHeight];
    const watch = new ResizeObserver(() => {
      if (field.clientWidth === width && field.clientHeight === height) return;
      fitField(field);
      [width, height] = [field.clientWidth, field.clientHeight];
    });
    watch.observe(field);
    return () => watch.disconnect();
  }, [fieldRef]);

  const choices = (
    <>
      <ModelChoice model={model} setModel={setModel} />
      {takesEffort(model) && <EffortChoice model={model} effort={effort} setEffort={setEffort} />}
      {!modeInFoot && <ModeChoice mode={mode} next={nextMode} threadMode={threadMode} works={works} setMode={setMode} />}
    </>
  );
  // While the engine cannot be reached there is nothing to choose: the reason stands above.
  if (folded) return online || starting ? <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-1.5">{choices}</div> : null;

  return (
    <div ref={box} data-takes-files="" className="flex min-w-0 flex-col rounded-lg border border-dp-field-edge bg-dp-field transition-[border-color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:border-dp-field-edge-hover has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-dp-accent/70">
      {commands.menu}
      <FileChips
        files={files}
        online={online}
        remove={(id) => {
          removeFile(id);
          fieldRef.current?.focus();
        }}
        retry={retryFile}
      />
      <div className="relative flex min-w-0">
        <RefLayer draft={draft} images={images} fieldRef={fieldRef} className={FIELD_TEXT} />
        <textarea
          ref={fieldRef}
          data-chat-field=""
          rows={1}
          value={draft}
          aria-label={t.label(name)}
          placeholder={t.placeholder(name)}
          spellCheck
          {...commands.field}
          onChange={(event) => setDraft(event.target.value)}
          onPaste={(event) => {
            // A picture or files: attached, and not the canvas's to paste. Words are pasted as everywhere, and a pasted
            // block is noted as not typed (`@/agents/typedWords`).
            const pasted = [...event.clipboardData.files];
            if (pasted.length === 0) return onPasted(event.clipboardData.getData("text/plain"));
            event.preventDefault();
            event.stopPropagation();
            attachHere(pasted);
          }}
          className={`relative min-h-9 w-full resize-none bg-transparent ${files.length > 0 ? FIELD_ROOM.withFiles : FIELD_ROOM.alone} ${FIELD_TEXT} text-dp-text outline-none placeholder:text-dp-text-3`}
        />
      </div>
      {elsewhere.length > 0 && (
        <p role="status" className="px-3 pb-1 text-xs text-dp-text-2">
          {t.elsewhere(elsewhere)}
        </p>
      )}
      {denies && ready && (
        <p role="status" className="px-3 pb-1 text-xs text-dp-wait">
          {t.denies}
        </p>
      )}
      {/* On two lines in a narrow card rather than past its edge. */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-1.5 pb-1.5">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            attachHere([...(event.target.files ?? [])]);
            // The same file picked again is news again.
            event.target.value = "";
          }}
        />
        <HintedButton size="icon-xs" variant="ghost" aria-label={f.add} hint={f.add} hintSide="top" disabled={!online && !starting} className="text-dp-text-2" onClick={() => picker.current?.click()}>
          <Paperclip />
        </HintedButton>
        {stopped ? (
          <span role="status" className="min-w-0 px-1.5 text-xs text-dp-text-2">
            {t.kept}
          </span>
        ) : online || starting ? (
          choices
        ) : (
          <span role="status" className="flex min-w-0 items-center gap-1.5 px-1.5 text-xs text-dp-text-2">
            <Loader2 aria-hidden className="size-3.5 shrink-0 dp-turning" />
            <span className="truncate">{t.reconnecting}</span>
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {phase === "running" && ready && (
            <HintedButton size="sm" variant="ghost" hint={t.steerHint} hintSide="top" onClick={() => send({ steer: true })}>
              {t.steer}
            </HintedButton>
          )}
          {works && (
            <Button type="button" size="sm" variant="outline" disabled={phase === "stopping" || !online} onClick={stop}>
              {phase === "stopping" ? (
                t.stopping
              ) : (
                <>
                  <Square aria-hidden />
                  {t.stop}
                </>
              )}
            </Button>
          )}
          <HintedButton size="icon-sm" aria-label={works ? t.queue : t.send} hint={waitsFor ?? (works ? t.queue : t.send)} hintSide="top" disabled={!ready} onClick={() => send()}>
            <ArrowUp />
          </HintedButton>
        </span>
      </div>
    </div>
  );
}

/** The model of the chat's next turns. */
const ModelChoice = memo(function ModelChoice({ model, setModel }: { model: string; setModel: (model: string) => void }) {
  const t = useMessages(chatMessages).field;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // On the canvas no key of a chat climbs past it, the menu's own opening keys included: they are heard here.
  useNativeKeyDown(trigger, (event) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "ArrowDown") return;
    event.preventDefault();
    setOpen(true);
  });
  const label = modelLabel(model);
  const offered = useClaudeChoices(model);
  // The one it had when the card opened stays on the list once another is picked: there is a way back to it.
  const [had] = useState(model);
  const choices = !had || offered.some((choice) => choice.model === had) ? offered : [{ model: had, modelLabel: modelLabel(had) }, ...offered];
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" size="xs" variant="ghost" aria-label={`${t.model}: ${label}`} className="min-w-0 shrink text-dp-text-2">
          <span className="truncate">{label}</span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="min-w-44">
        <DropdownMenuLabel>{t.modelHint}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={model} onValueChange={setModel}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice.model} value={choice.model}>
              {choice.modelLabel}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
