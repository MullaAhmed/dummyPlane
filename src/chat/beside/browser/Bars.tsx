/* The browser's own bars over the picture: its tabs, then where the tab goes and at what size. */
import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, Eye, Moon, MousePointerClick, Plus, RotateCw, RotateCwSquare, Smartphone, X } from "lucide-react";
import { CHROME_ATTRIBUTE } from "@/canvas/liveControls";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PreviewUrlNormalizationError, resolveAddressBarInput } from "@/engine/browser/address";
import { DEVICE_KINDS, DEVICES, deviceOf, deviceViewport, type DeviceKind, type Size, type ViewportSetting } from "@/engine/browser/devices";
import type { BrowserTab } from "@/engine/browser/tabs";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { browserMessages } from "./messages";

/** A tab's name: its page's title, else its address. */
export const tabName = (tab: BrowserTab, blank: string): string => tab.navStatus.title?.trim() || tab.navStatus.url?.replace(/^about:blank$/, "") || blank;

export function TabStrip({
  tabs,
  current,
  wanted,
  asleep = new Set(),
  onPick,
  onClose,
  onNew,
}: {
  tabs: readonly BrowserTab[];
  current: string | null;
  /** The tabs an agent asked to have seen, not yet looked at. */
  wanted: ReadonlySet<string>;
  /** Tabs put to sleep while unseen: they open again when picked. */
  asleep?: ReadonlySet<string>;
  onPick: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onNew: () => void;
}) {
  const t = useMessages(browserMessages);
  const list = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent, index: number) => {
    // Handled keys are the tabs': on the canvas, Delete and the arrows would else act on the node itself.
    if (event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation();
      return onClose(tabs[index].tabId);
    }
    const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const next = tabs[(to + tabs.length) % tabs.length];
    onPick(next.tabId);
    list.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.tabId)}"]`)?.focus();
  };
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-dp-line px-2 py-1">
      <div ref={list} role="tablist" aria-label={t.tabs} className="flex min-w-0 items-center gap-1 overflow-x-auto p-0.5">
        {tabs.map((tab, index) => {
          const selected = tab.tabId === current;
          const name = tabName(tab, t.newTab);
          return (
            <div key={tab.tabId} role="presentation" className={cn("flex min-w-0 shrink-0 items-center rounded-md", selected ? "bg-dp-pill-on ring-1 ring-dp-line" : "hover:bg-dp-hover")}>
              <button
                type="button"
                role="tab"
                data-tab={tab.tabId}
                aria-selected={selected}
                tabIndex={selected || (current === null && index === 0) ? 0 : -1}
                onClick={() => onPick(tab.tabId)}
                onKeyDown={(event) => move(event, index)}
                title={tab.navStatus.url}
                className={cn(
                  "flex h-7 max-w-44 items-center gap-1.5 rounded-md pl-2 text-(length:--text-ui) outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70",
                  selected ? "text-dp-text" : "text-dp-text-2",
                )}
              >
                {asleep.has(tab.tabId) && (
                  <>
                    <Moon aria-hidden data-tab-sleeping="" className="size-3.5 shrink-0 text-dp-text-2" />
                    <span className="sr-only">{t.asleep}.</span>
                  </>
                )}
                {wanted.has(tab.tabId) && (
                  <>
                    <Eye aria-hidden data-tab-wanted="" className="size-3.5 shrink-0 text-dp-wait" />
                    <span className="sr-only">{t.wanted}.</span>
                  </>
                )}
                <span className="truncate">{name}</span>
              </button>
              <IconButton label={t.closeTab(name)} tabIndex={selected ? 0 : -1} onClick={() => onClose(tab.tabId)} className="size-6">
                <X />
              </IconButton>
            </div>
          );
        })}
      </div>
      <IconButton label={t.newTab} onClick={onNew}>
        <Plus />
      </IconButton>
    </div>
  );
}

const FIT = "fit";
const CUSTOM = "custom";

/** The size a picked entry of the picker sets: Fit, or a listed size. */
export const viewportFor = (value: string): ViewportSetting | null => (value === FIT ? { _tag: "fill" } : deviceViewport(value));

export function Toolbar({
  tab,
  locked,
  page,
  onAddress,
  onHistory,
  onReload,
  onViewport,
  pick,
}: {
  tab: BrowserTab | null;
  /** Someone else holds the tab: it goes nowhere at the person's word. */
  locked: boolean;
  /** The page's size as the picture last said it. */
  page: Size | null;
  onAddress: (url: string) => void;
  onHistory: (delta: -1 | 1) => void;
  onReload: () => void;
  onViewport: (viewport: ViewportSetting) => void;
  /** Pointing at something in the page for the chat: whether it goes on, and why it cannot now. Absent where no page can be picked from. */
  pick?: { on: boolean; why: string | null; toggle: () => void };
}) {
  const t = useMessages(browserMessages);
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const shown = tab?.navStatus.url?.replace(/^about:blank$/, "") ?? "";

  const go = () => {
    const text = draft ?? shown;
    if (!text.trim()) return;
    try {
      const url = resolveAddressBarInput(text);
      setWrong(null);
      setDraft(null);
      onAddress(url);
    } catch (error) {
      if (!(error instanceof PreviewUrlNormalizationError)) throw error;
      setWrong(error.reason === "unsupported-protocol" ? t.notWeb : t.badAddress);
    }
  };

  const viewport = tab?.viewport;
  const preset = deviceOf(viewport);
  const size = !viewport || viewport._tag === "fill" ? FIT : (preset?.id ?? CUSTOM);
  const groups: Record<DeviceKind, string> = { laptop: t.laptops, desktop: t.desktops, tablet: t.tablets, phone: t.phones };
  const figures = viewport && viewport._tag !== "fill" ? viewport : page;
  const off = locked || !tab;

  return (
    <div className="shrink-0 border-b border-dp-line px-2 py-1">
      <div className="flex flex-wrap items-center gap-1">
        <span className="flex shrink-0 items-center">
          <IconButton label={t.back} disabled={off || !tab.canGoBack} onClick={() => onHistory(-1)}>
            <ArrowLeft />
          </IconButton>
          <IconButton label={t.forward} disabled={off || !tab.canGoForward} onClick={() => onHistory(1)}>
            <ArrowRight />
          </IconButton>
          <IconButton label={t.reload} disabled={off} onClick={onReload}>
            <RotateCw />
          </IconButton>
        </span>
        <form
          className="min-w-40 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            go();
          }}
        >
          <Input
            aria-label={t.address}
            aria-invalid={wrong !== null}
            placeholder={t.addressHint}
            value={draft ?? shown}
            readOnly={locked}
            autoComplete="off"
            spellCheck={false}
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setDraft(event.target.value);
              setWrong(null);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              setDraft(null);
              setWrong(null);
            }}
            className="h-7"
          />
        </form>
        {tab && (
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {pick && (
              // Pressed at once on the canvas too, in a node that is not the active one: nothing else says the page is to be used.
              <span {...{ [CHROME_ATTRIBUTE]: "" }} className="flex">
                {/* `aria-disabled`, not `disabled`: its hint says why. */}
                <IconButton
                  label={t.pick.start}
                  hint={pick.on ? t.pick.stop : (pick.why ?? t.pick.start)}
                  hintSide="top"
                  aria-pressed={pick.on}
                  aria-disabled={(!pick.on && pick.why !== null) || undefined}
                  className="aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-pressed:border-dp-accent aria-pressed:bg-dp-accent-soft aria-pressed:text-dp-text aria-pressed:hover:bg-dp-accent-soft"
                  onClick={() => (pick.on || pick.why === null) && pick.toggle()}
                >
                  <MousePointerClick />
                </IconButton>
              </span>
            )}
            <Select
              value={size}
              onValueChange={(next) => {
                const picked = viewportFor(next);
                if (picked) onViewport(picked);
              }}
            >
              <SelectTrigger size="sm" aria-label={t.size} className="w-auto max-w-40 gap-1.5">
                <Smartphone aria-hidden className="size-3.5" />
                {/* The name alone: the figures stand beside the picker. */}
                <SelectValue>{size === FIT ? t.fit : (preset?.label ?? t.custom)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={FIT}>{t.fit}</SelectItem>
                {size === CUSTOM && (
                  <SelectItem value={CUSTOM} disabled>
                    {t.custom}
                  </SelectItem>
                )}
                {DEVICE_KINDS.map((kind) => (
                  <SelectGroup key={kind} data-sizes={kind}>
                    <SelectLabel>{groups[kind]}</SelectLabel>
                    {DEVICES.filter((device) => device.kind === kind).map((device) => (
                      <SelectItem key={device.id} value={device.id}>
                        {/* The figures in a column of their own, so the list reads down. */}
                        <span className="flex w-56 items-baseline justify-between gap-3">
                          <span className="truncate">{device.label}</span>
                          <span className="shrink-0 font-mono text-xs text-dp-text-2 tabular-nums">{t.figures(device.width, device.height)}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
            {figures && (
              <span data-page-size="" className="font-mono text-xs whitespace-nowrap text-dp-text-2 tabular-nums">
                {t.figures(figures.width, figures.height)}
              </span>
            )}
            {preset && viewport?._tag === "preset" && (
              <IconButton label={t.rotate} aria-pressed={viewport.width !== preset.width} onClick={() => onViewport(deviceViewport(preset.id, viewport.width === preset.width)!)}>
                <RotateCwSquare />
              </IconButton>
            )}
          </span>
        )}
      </div>
      {wrong && (
        <p role="alert" className="pt-1 text-xs text-dp-danger">
          {wrong}
        </p>
      )}
    </div>
  );
}
