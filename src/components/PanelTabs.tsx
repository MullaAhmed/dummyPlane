import { createContext, useContext, type ComponentProps } from "react";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroupItem } from "@/components/ui/toggle-group";

/**
 * The tabs of a panel or a page: shadcn's Tabs in the house skin, in two looks. One rule says which
 * (docs/design-system.md, Surfaces and layers):
 * 1. Tabs that switch the whole body of a panel or a page are underlined (`look="line"`, or `bar` in a bar that
 *    draws the hairline itself): the names on the bar's own hairline, the chosen one underlined in ink.
 * 2. One underlined row per panel: tabs inside one of its pages are the boxed ones.
 * 3. A choice inside a view (a filter, how a note is shown, what a diff compares with) is boxed, written with
 *    Tabs or with a ToggleGroup: small soft tabs, the chosen one in the accent's tint and bordered in the accent
 *    (the tint alone reads 1.2-1.4:1 on the surface).
 * 4. Tabs of things a person opens (terminals in the dock, files, browser pages) are chips of their own.
 * Both looks follow the design system: hover tints with --dp-hover (the line look, which has no padding
 * to fill, half-draws its underline under the pointer: its label steps only from text-2 to text, which
 * the dark palettes barely tell apart), the chosen one keeps its tint under the pointer, nothing moves or
 * changes size on hover, the focus ring shows on the keyboard only, and only the listed properties
 * transition, on the motion tokens.
 */

/** Radix picks a tab on mousedown, keys and focus; a bare click (assistive tech, scripts) picks it too. */
const Pick = createContext<((value: string) => void) | null>(null);

type Look = "soft" | "line";
/**
 * The bars that hold a line row and draw its hairline, by their height: the labels centred in the bar, the underline
 * dropped onto the bar's rule (31px of tab, so the gap under it is whole).
 */
const BARS = {
  36: "h-7.75 group-data-horizontal/tabs:after:bottom-[-3px]",
  40: "h-7.75 group-data-horizontal/tabs:after:bottom-[-5px]",
  44: "h-7.75 group-data-horizontal/tabs:after:bottom-[-7px]",
} as const;
type Bar = keyof typeof BARS;
/**
 * A bar tab's focus ring is a box of its own round the label, 6 px past the word on each side and 2 px inside the tab's
 * height: the label's own offset outline touched the word at both sides and the panel's top edge.
 */
const BAR_FOCUS =
  "focus-visible:outline-0 focus-visible:before:absolute focus-visible:before:-inset-x-1.5 focus-visible:before:inset-y-0.5 focus-visible:before:rounded-sm focus-visible:before:outline-2 focus-visible:before:outline-dp-accent/70";
/** The list's look, for its tabs. */
const LookOf = createContext<{ look: Look; bar?: Bar }>({ look: "soft" });

const SOFT =
  "h-7 flex-none rounded-md border-transparent px-2.5 py-0 text-(length:--text-ui) font-normal text-dp-text-2 transition-[background-color,border-color,color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-[background-color,border-color,color] hover:bg-dp-hover hover:text-dp-text active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:outline-none";

/**
 * As wide as its label, no side padding: the first label starts on the panel's edge, under its
 * title. The underline is shadcn's line one (the ::after), moved onto the list's hairline; the
 * focus ring stands 2 px off the label: an outline, as a ring's own gap is painted in the surface, which is glass on a
 * page and lets the ring show through it, twice as heavy.
 */
const LINE =
  "h-8 flex-none rounded-sm border-transparent px-0 py-0 text-(length:--text-ui) font-normal text-dp-text-2 transition-[color] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:text-dp-text hover:after:opacity-50 focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dp-accent/70 data-active:bg-transparent data-active:text-dp-text data-active:hover:after:opacity-100 after:bg-dp-accent after:duration-(--dp-dur-fast) after:ease-(--dp-ease-out) motion-reduce:after:transition-none group-data-horizontal/tabs:after:-bottom-px";

export function PanelTabs({ onValueChange, className, ...props }: ComponentProps<typeof Tabs>) {
  return (
    <Pick value={onValueChange ?? null}>
      <Tabs onValueChange={onValueChange} className={cn("gap-0", className)} {...props} />
    </Pick>
  );
}

/**
 * `look="line"`: the tabs on a hairline of their own, as wide as their labels. `bar`: the same in a bar of that height
 * which draws the hairline. Never a scroller: they must fit.
 */
export function PanelTabsList({ look, bar, className, ...props }: Omit<ComponentProps<typeof TabsList>, "variant"> & { look?: Look; bar?: Bar }) {
  const drawn: Look = bar ? "line" : (look ?? "soft");
  return (
    <LookOf value={{ look: drawn, bar }}>
      <TabsList
        variant={drawn === "line" ? "line" : "default"}
        className={cn(
          "gap-1 rounded-none bg-transparent p-0 group-data-horizontal/tabs:h-auto",
          drawn === "line" && "justify-start gap-4",
          drawn === "line" && !bar && "border-b border-dp-line",
          className,
        )}
        {...props}
      />
    </LookOf>
  );
}

export function PanelTabsTrigger({ value, onClick, className, ...props }: ComponentProps<typeof TabsTrigger>) {
  const pick = useContext(Pick);
  const { look, bar } = useContext(LookOf);
  return (
    <TabsTrigger
      value={value}
      onClick={(event) => {
        onClick?.(event);
        pick?.(value);
      }}
      className={cn(
        look === "line" ? LINE : SOFT,
        look === "soft" &&
          "data-active:hover:bg-dp-accent-soft group-data-[variant=default]/tabs-list:data-active:shadow-none",
        bar && [BARS[bar], BAR_FOCUS],
        className,
      )}
      {...props}
    />
  );
}

/** A view's page: it fills what the bar leaves. Radix makes it a tab stop, so it shows its focus. */
export function PanelTabsContent({ className, ...props }: ComponentProps<typeof TabsContent>) {
  return <TabsContent className={cn("flex min-h-0 flex-col focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70", className)} {...props} />;
}

/** A choice in a panel's bar beside the tabs (a single-choice ToggleGroup): the Toggle's choice look, which the soft tabs match. */
export function PanelToggleItem(props: ComponentProps<typeof ToggleGroupItem>) {
  return <ToggleGroupItem variant="choice" size="sm" {...props} />;
}
