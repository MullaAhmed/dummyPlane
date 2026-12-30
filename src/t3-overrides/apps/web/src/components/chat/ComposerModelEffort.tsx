// dummyPlane override of apps/web/src/components/chat/ComposerModelEffort.tsx: the page's own parts, then the two buttons that
// stand in place of its one (the ComposerControlsBar.tsx patch): the model, then the effort, as under the field of a chat's card
// (src/chat/ModelMenu.tsx, src/chat/EffortChoice.tsx). The list, the names and the words are the app's (t3/model.ts). For a chat
// with a card a pick goes to the app, and what is shown is what the app says it runs on; a chat not started yet is the page's own
// draft. Until the app said its list, and for a provider that is not Claude, the page's one button stands.
import { useRef, useState, useSyncExternalStore } from "react";
import { Slider } from "@base-ui/react/slider";
import { ChevronDownIcon, ChevronRightIcon, WorkflowIcon, ZapIcon } from "lucide-react";
import { ComposerControl, type ComposerControlSize } from "~/components/chat/ComposerControl";
import { useComposerMenuProps } from "~/components/chat/composerEventScope";
import type { TraitsSelectionInput } from "~/components/chat/TraitsPicker";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuRadioItemIndicator, MenuSearchInput, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useComposerDraftStore } from "~/composerDraftStore";
// @ts-expect-error resolved by t3/vite.config.ts: what the buttons show and pick (t3/model.ts).
import { drafted, effortSaid, effortWord, listed, markedNow, optionsWith, switchesNow, type ModelChange, type ModelNow, type Models, type ModelSwitch, type Offered } from "dp:model";

export * from "t3-upstream:apps/web/src/components/chat/ComposerModelEffort.tsx";

type Bridge = {
  subscribe: (listener: () => void) => () => void;
  models?: () => Models | null;
  modelOf?: (threadId: string) => ModelNow | null;
  pickModel?: (threadId: string, change: ModelChange) => Promise<string | null>;
};
const bridge = (): Bridge | undefined => (window as unknown as { __dpBridge?: Bridge }).__dpBridge;
const none = () => () => undefined;

/** The app's list, and what thread `threadId` runs on as its card says it; no list while the page's own button stands. */
export function useDpModels(threadId: string | null, provider: string): { models: Models | null; said: ModelNow | null } {
  const b = bridge();
  const models = useSyncExternalStore(b?.subscribe ?? none, () => b?.models?.() ?? null);
  const said = useSyncExternalStore(b?.subscribe ?? none, () => (threadId && b?.modelOf?.(threadId)) || null);
  return { models: provider === "claudeAgent" ? models : null, said };
}

interface Props {
  models: Models;
  said: ModelNow | null;
  threadId: string | null;
  /** The page's own state of it: what a chat not started yet will run on. */
  traits: TraitsSelectionInput | null;
  model: string;
  name: string;
  onDraftModel: (model: string) => void;
  size: ComposerControlSize;
  align: "start" | "end";
  disabled: boolean;
  /** A waiting message is being changed: it keeps the model it was sent with. */
  held: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TRIGGER = "min-w-0 shrink data-popup-open:bg-accent data-popup-open:text-foreground";
const ROW = "data-checked:bg-transparent data-highlighted:bg-accent";

/** One of each chat's: what its model was when it opened is this chat's (`key`). */
export function DpModelAndEffort(props: Props) {
  const { models, said, threadId, traits, size, held } = props;
  const now = said ?? drafted(models, props.model, props.name, traits?.modelOptions);
  const pick = async (change: ModelChange) => {
    if (said && threadId) {
      const why = await bridge()?.pickModel?.(threadId, change);
      if (why) toastManager.add({ type: "error", title: why });
      return;
    }
    if (change.model !== undefined) return props.onDraftModel(change.model);
    const target = traits && (("threadRef" in traits && traits.threadRef) || ("draftId" in traits && traits.draftId));
    if (!target) return;
    useComposerDraftStore.getState().setProviderModelOptions(target, traits.provider, optionsWith(traits.modelOptions, change), { ...(traits.instanceId ? { instanceId: traits.instanceId } : {}), model: traits.model, persistSticky: true });
    if ("onDraftModelOptionsChange" in traits) traits.onDraftModelOptionsChange?.();
  };
  const buttons = (
    // Measured as the page's one button was, to tell what of the row has room (restingComposerControlsMeasurement.ts).
    <span data-chat-provider-model-picker="true" data-dp-model-effort="" className={size === "xs" ? "flex min-w-24 shrink items-center" : "flex min-w-24 shrink items-center gap-0.5"}>
      <ModelButton {...props} now={now} pick={pick} />
      {now.levels.length + now.switches.length > 0 ? <EffortButton {...props} now={now} pick={pick} /> : null}
    </span>
  );
  // On a disabled button no tooltip shows: the span has it.
  return held ? (
    <SharedTooltipTrigger render={<span className="flex min-w-0" />} label="A waiting message keeps the model it was sent with">
      {buttons}
    </SharedTooltipTrigger>
  ) : (
    buttons
  );
}

type ButtonProps = Props & { now: ModelNow; pick: (change: ModelChange) => Promise<void> };

function ModelButton({ models, now, pick, size, align, disabled, open, onOpenChange }: ButtonProps) {
  const words = models.words;
  const floating = useComposerMenuProps();
  // The one it had when the chat opened stays on the list once another is picked: there is a way back to it.
  const [had] = useState(now);
  const [query, setQuery] = useState("");
  const [unfolded, setUnfolded] = useState<boolean | null>(null);
  const isOlder = models.older.some(({ model }: Offered) => model === now.model);
  const older = unfolded ?? isOlder;
  const rows = listed(models, [now, had], query);
  const first = [...rows.own, ...rows.proxy, ...rows.older][0];
  const field = (input: HTMLInputElement | null) => void (input && requestAnimationFrame(() => input.focus({ preventScroll: true })));
  const choose = (model: string) => {
    onOpenChange(false);
    if (model !== now.model) void pick({ model });
  };
  const row = ({ model, name }: Offered) => (
    <MenuRadioItem key={model} value={model} label={name} closeOnClick className={ROW}>
      <span className="flex items-center gap-3">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <MenuRadioItemIndicator />
      </span>
    </MenuRadioItem>
  );
  return (
    <Menu
      open={open}
      modal={false}
      // While words are typed the pointer leaves them the keyboard.
      highlightItemOnHover={query === ""}
      onOpenChange={(next) => onOpenChange(next && !disabled)}
      onOpenChangeComplete={(next) => {
        if (next) return;
        setQuery("");
        setUnfolded(null);
      }}
    >
      <MenuTrigger render={<ComposerControl size={size} disabled={disabled} aria-label={`${words.model}: ${now.name}`} className={TRIGGER} />}>
        <span data-chat-provider-model-picker-label="true" className="max-w-56 min-w-0 truncate">
          {now.name}
        </span>
        <ChevronDownIcon aria-hidden="true" data-composer-control-chevron="" className="size-3" />
      </MenuTrigger>
      <MenuPopup side="top" align={align} sideOffset={6} className="min-w-52" data-dp-model-menu="" {...floating}>
        {/* What the group names is a pick of it: when it counts. */}
        <MenuGroup>
          <MenuGroupLabel>{now.works ? words.modelLater : words.modelHint}</MenuGroupLabel>
          {models.own.length + models.proxy.length >= models.searchFrom ? (
            <MenuSearchInput
              ref={field}
              value={query}
              aria-label={words.searchModels}
              placeholder={words.searchModels}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing || !first) return;
                event.preventDefault();
                choose(first.model);
              }}
            />
          ) : null}
          {/* As tall as the card's list: the last row cut through the middle shows that more follow. */}
          <div className="max-h-[25.5rem] overflow-y-auto">
            <MenuRadioGroup value={now.model} onValueChange={choose}>
              {rows.own.map(row)}
              {rows.proxy.length > 0 ? (
                <>
                  {rows.own.length > 0 ? <MenuSeparator /> : null}
                  <div className="px-1.5 py-1.5 font-medium text-muted-foreground text-xs">{words.proxyModels}</div>
                  {rows.proxy.map(row)}
                </>
              ) : null}
              {rows.older.length > 0 ? (
                <>
                  <MenuSeparator />
                  {query ? (
                    <div className="px-1.5 py-1.5 font-medium text-muted-foreground text-xs">{words.olderModels}</div>
                  ) : (
                    <MenuItem closeOnClick={false} aria-expanded={older} data-older-models="" onClick={() => setUnfolded(!older)}>
                      <span className="min-w-0 flex-1 truncate">{words.olderModels}</span>
                      {older ? <ChevronDownIcon aria-hidden="true" /> : <ChevronRightIcon aria-hidden="true" />}
                    </MenuItem>
                  )}
                  {older || query ? rows.older.map(row) : null}
                </>
              ) : null}
            </MenuRadioGroup>
            {first ? null : <p className="px-1.5 py-1.5 text-muted-foreground text-xs">{words.noModel}</p>}
          </div>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

const MARKS: Partial<Record<ModelSwitch, React.ReactNode>> = {
  fast: <ZapIcon key="fast" aria-hidden="true" data-composer-control-icon="" data-mark="fast" className="size-3 fill-current text-current!" />,
  ultracode: <WorkflowIcon key="ultracode" aria-hidden="true" data-composer-control-icon="" data-mark="ultracode" className="size-3 text-current!" />,
};

function EffortButton({ models, now, pick, size, align, disabled }: ButtonProps) {
  const words = models.words;
  const floating = useComposerMenuProps();
  /** The thumb; for a model that takes no level, its one switch. */
  const first = useRef<HTMLElement>(null);
  const levels = now.levels.length > 0;
  const switches: { name: ModelSwitch; on: boolean }[] = switchesNow(now);
  const nameOf = (level: string | undefined) => words.efforts[level ?? ""] ?? level ?? "";
  return (
    <Popover>
      <PopoverTrigger render={<ComposerControl size={size} disabled={disabled} aria-label={effortSaid(now, words)} data-composer-shortcut="composer.effort" data-dp-effort={now.effort ?? ""} className={TRIGGER} />}>
        <span data-composer-control-label="" className="min-w-0 truncate">
          {effortWord(now, words)}
        </span>
        {markedNow(now).map((name: ModelSwitch) => MARKS[name])}
        <ChevronDownIcon aria-hidden="true" data-composer-control-chevron="" className="size-3" />
      </PopoverTrigger>
      <PopoverPopup side="top" align={align} sideOffset={6} padding="none" className="w-72" aria-label={levels ? words.effort : words.switches.thinking.name} initialFocus={first} {...floating}>
        <div data-dp-effort-menu="" className="flex w-full flex-col gap-1.5 p-3">
          <p className="text-muted-foreground text-xs leading-4">{levels ? (now.works ? words.effortLater : words.effortHint) : now.works ? words.modelLater : words.modelHint}</p>
          {levels ? <EffortStops levels={now.levels} level={now.effort} label={words.effort} nameOf={nameOf} thumb={first as React.Ref<HTMLInputElement>} pick={(effort) => pick({ effort })} /> : null}
          {switches.length > 0 || now.windows ? (
            <div className={levels ? "flex flex-col gap-0.5 border-border border-t pt-2" : "flex flex-col gap-0.5"}>
              {switches.map(({ name, on }, at) => (
                <label key={name} className="-mx-2 grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-md px-2 py-1 hover:bg-accent">
                  <span className="truncate text-sm text-foreground leading-5">{words.switches[name].name}</span>
                  <Switch
                    ref={levels || at > 0 ? undefined : first}
                    checked={on}
                    aria-label={words.switches[name].name}
                    data-model-switch={name}
                    onCheckedChange={(next) => void pick({ [name]: next })}
                    className="border border-transparent p-px data-unchecked:border-muted-foreground/70 data-unchecked:bg-transparent data-unchecked:[&_[data-slot=switch-thumb]]:scale-75 data-unchecked:[&_[data-slot=switch-thumb]]:bg-muted-foreground"
                  />
                  <span className="col-span-2 text-muted-foreground text-xs leading-4">{words.switches[name].does}</span>
                </label>
              ))}
              {now.windows ? <WindowRow now={now} words={words} pick={pick} /> : null}
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** The card's row (src/canvas/ContextWindowRow.tsx): the sizes side by side, the one it runs with marked. */
function WindowRow({ now, words, pick }: { now: ModelNow; words: Models["words"]; pick: ButtonProps["pick"] }) {
  const { name, does } = words.switches.contextWindow;
  return (
    <div data-context-window={now.contextWindow} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-1">
      <span className="truncate text-sm text-foreground leading-5">{name}</span>
      {/* One is always chosen: pressing the one in force keeps it. */}
      <ToggleGroup variant="default" size="xs" aria-label={name} value={[now.contextWindow ?? ""]} onValueChange={([next]: string[]) => next && void pick({ contextWindow: next })}>
        {now.windows?.map((one) => (
          <ToggleGroupItem key={one.id} value={one.id} className="px-1.5 font-normal text-muted-foreground text-xs hover:text-foreground data-pressed:border-primary data-pressed:bg-accent data-pressed:text-foreground sm:text-xs">
            {one.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <span className="col-span-2 text-muted-foreground text-xs leading-4">{does}</span>
    </div>
  );
}

/** Half the thumb: it stays inside the track, so a stop sits this far in from each end. */
const THUMB_HALF = 7;
const stopLeft = (percent: number) => `calc(${percent}% + ${THUMB_HALF - (percent * THUMB_HALF) / 50}px)`;

/** The card's slider (src/canvas/EffortSlider.tsx): a stop for each level, which follows a drag at once and is set as it ends. */
function EffortStops({ levels, level, label, nameOf, thumb, pick }: { levels: string[]; level: string | undefined; label: string; nameOf: (level: string | undefined) => string; thumb: React.Ref<HTMLInputElement>; pick: (level: string) => Promise<void> }) {
  /** Where a drag or a pick has the thumb, until the app says it holds. */
  const [moving, setMoving] = useState<number | null>(null);
  const shown = moving ?? Math.max(0, levels.indexOf(level ?? ""));
  const last = levels.length - 1;
  return (
    <div className="flex h-7 min-w-0 items-center gap-3">
      <Slider.Root
        min={0}
        max={Math.max(1, last)}
        step={1}
        value={shown}
        disabled={last === 0}
        thumbAlignment="edge"
        onValueChange={(next) => setMoving(Number(next))}
        onValueCommitted={(next) => {
          const picked = levels[Number(next)];
          if (!picked || picked === level) return setMoving(null);
          void pick(picked).finally(() => setMoving(null));
        }}
        className="min-w-0 flex-1"
      >
        <Slider.Control className="flex h-7 w-full cursor-pointer touch-none select-none items-center">
          <Slider.Track className="relative h-0.5 w-full rounded-full bg-foreground/25">
            <Slider.Indicator className="rounded-full bg-muted-foreground" />
            {levels.slice(1, -1).map((name, at) => (
              <span key={name} aria-hidden="true" className="absolute -top-0.5 h-1.5 w-px -translate-x-1/2 bg-muted-foreground" style={{ left: stopLeft(((at + 1) / last) * 100) }} />
            ))}
            <Slider.Thumb inputRef={thumb} getAriaLabel={() => label} getAriaValueText={(_, value) => nameOf(levels[value])} className="size-3.5 rounded-full bg-foreground outline-none has-focus-visible:ring-2 has-focus-visible:ring-ring" />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
      <span data-effort="" aria-hidden="true" className="w-18 shrink-0 truncate text-sm text-foreground">
        {nameOf(levels[shown])}
      </span>
    </div>
  );
}
