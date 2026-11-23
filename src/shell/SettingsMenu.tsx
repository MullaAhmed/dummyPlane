import { useId, useRef, type ReactElement, type ReactNode } from "react";
import { Bell, LayoutGrid, LocateFixed, Route, Settings } from "lucide-react";
import { setAutoArrange, useAutoArrange } from "@/app/autoArrangeSetting";
import { setFollowWaiting, useFollowWaiting } from "@/app/followWaitingSetting";
import { setNativeNotifications, useNativeNotifications } from "@/app/nativeNotifications";
import { setModelRouterOn, useModelRouter } from "@/app/modelRouterSetting";
import { PALETTES, readThemeChoice, setThemeChoice, usePalette, type ThemeChoice } from "@/app/theme";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMessages } from "@/i18n";
import { settingsMessages } from "@/settings/messages";
import { enterSettings, openSettings } from "@/settings/settingsStore";
import { arrangeShown } from "./arrangeShown";
import { shellMessages } from "./messages";

/*
 * The row itself (32 px, the UI step, an 8 px gap after a 16 px icon) is the menu primitive's own anatomy, so every label
 * starts on the same line and every tick sits in the same column; the highlight snaps, like every menu row
 * (docs/design-system.md, Interaction: no transition on the fill). Only the padding is set here.
 */
/** An action. */
const ITEM = "px-2";
/** A setting: its tick sits at the right, so the row keeps room for it. */
const CHOICE = "pl-2 pr-8";
/** The leading icons stay a step quieter than the labels; a highlighted row lights them up. */
const ICON = "text-dp-text-2";
/** A group's name: the menu label already wears `.dp-label`; this sets it closer to its rows than to the group above. */
const LABEL = "px-2 pb-1 pt-1";
/** A hairline with room on both sides: the groups read apart. */
const SEPARATOR = "-mx-1 my-2";

/** A setting changes in place: the menu stays open on its new state, where an action closes it. */
const stayOpen = (event: Event) => event.preventDefault();

/** A labelled group of the menu: the label names the group for a screen reader too. */
function Section({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <DropdownMenuGroup aria-labelledby={id}>
      <DropdownMenuLabel id={id} className={LABEL}>
        {label}
      </DropdownMenuLabel>
      {children}
    </DropdownMenuGroup>
  );
}

/** A palette in miniature: its canvas, and its accent at the centre. */
function Swatch({ palette }: { palette: ThemeChoice }) {
  const { canvas, accent } = PALETTES[palette];
  return (
    <span aria-hidden className="grid size-4 shrink-0 place-items-center rounded-sm ring-1 ring-dp-line ring-inset" style={{ backgroundColor: canvas }}>
      <span className="size-1.5 rounded-full" style={{ backgroundColor: accent }} />
    </span>
  );
}

/**
 * Gear menu: the shortcuts to the settings changed most, eight rows, none a submenu or a dialog. The theme first; then
 * four switches (Auto-arrange, Go to agents that ask, Windows notifications, Model router); then the way to the
 * Settings page, which holds every setting, these included (`src/settings`).
 */
export function SettingsMenu({
  trigger,
  side = "bottom",
  align = "end",
}: {
  trigger: ReactElement;
  side?: "bottom" | "left";
  align?: "start" | "end";
}) {
  const t = useMessages(shellMessages).settings;
  const pageT = useMessages(settingsMessages);
  const choice = usePalette();
  const nativeNotifications = useNativeNotifications();
  const followWaiting = useFollowWaiting();
  const autoArrange = useAutoArrange();
  const modelRouter = useModelRouter((s) => s.on);
  // "All settings…" was chosen: the menu's close gives the keyboard to Settings, not back to the gear.
  const toPage = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      {/* Opened from the rail: the toasts lift clear of it (toastLift.ts). */}
      <DropdownMenuContent
        side={side}
        align={align}
        sideOffset={12}
        data-rail-overlay=""
        className="w-64 p-1"
        onCloseAutoFocus={(event) => {
          if (!toPage.current) return;
          toPage.current = false;
          event.preventDefault();
          enterSettings();
        }}
      >
        <Section label={t.theme}>
          <DropdownMenuRadioGroup value={choice} onValueChange={(value) => void setThemeChoice(readThemeChoice(value))}>
            {(Object.keys(PALETTES) as ThemeChoice[]).map((palette) => (
              <DropdownMenuRadioItem key={palette} className={CHOICE} value={palette} onSelect={stayOpen}>
                <Swatch palette={palette} />
                {t.palettes[palette]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Section>
        <DropdownMenuSeparator className={SEPARATOR} />
        <DropdownMenuGroup>
          <DropdownMenuCheckboxItem className={CHOICE} checked={autoArrange} onCheckedChange={(on) => void setAutoArrange(on === true, arrangeShown)} onSelect={stayOpen}>
            <LayoutGrid className={ICON} /> {t.autoArrange}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem className={CHOICE} checked={followWaiting} onCheckedChange={(on) => void setFollowWaiting(on === true)} onSelect={stayOpen}>
            <LocateFixed className={ICON} /> {t.followWaiting}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem
            className={CHOICE}
            checked={nativeNotifications}
            onCheckedChange={(on) => void setNativeNotifications(on === true)}
            onSelect={stayOpen}
          >
            <Bell className={ICON} /> {t.nativeNotifications}
          </DropdownMenuCheckboxItem>
          {/* On, every agent routes by level unless a terminal's or a Fleet's switch is set off; its levels' models are on the Settings page. */}
          <DropdownMenuCheckboxItem className={CHOICE} checked={modelRouter} onCheckedChange={(on) => void setModelRouterOn(on === true)} onSelect={stayOpen}>
            <Route className={ICON} /> {t.modelRouter}
          </DropdownMenuCheckboxItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className={SEPARATOR} />
        {/* Settings opens at once, the project's tab created the first time; the keyboard goes to it once the menu has
            gone (onCloseAutoFocus), or once the new tab is drawn, if that is later (settingsStore). */}
        <DropdownMenuItem
          data-all-settings
          className={ITEM}
          onSelect={() => {
            toPage.current = true;
            openSettings();
          }}
        >
          <Settings className={ICON} /> {pageT.allSettings}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
