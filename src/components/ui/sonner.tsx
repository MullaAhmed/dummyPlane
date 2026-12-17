import { useCallback, type ComponentProps } from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon, XIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * Each toast type's tone (docs/design-system.md, Alerts): its own icon shape, drawn in its status colour.
 * Never the colour alone, and the text stays `--dp-text`: the shape and the title say it too.
 */
export const TOAST_TONES = {
  success: "text-dp-ok",
  info: "text-dp-accent-ink",
  warning: "text-dp-wait",
  error: "text-dp-danger",
  loading: "text-dp-text-2",
  question: "text-dp-wait",
} as const

/** A toast's action: quiet words, not a box, at the end of the quiet line. 24 px high for the pointer; the ink under it, and where the toast asks. */
const TEXT_ACTION = cn(buttonVariants({ variant: "ghost", size: "xs" }), "-my-1 px-1.5 text-dp-text-2 hover:text-dp-text in-[.dp-toast-asks]:text-dp-text")

/**
 * The parts sonner draws, in the app's own classes: the title in the ink, the line under it a step quieter, the
 * action and the cancel as quiet words (Undo weighs less than what it undoes), the close of a toast that stays. `index.css`
 * places them (one grid for every toast) and hands them back from sonner's injected style, or its rules would win over the classes.
 */
export const TOAST_CLASSES = {
  title: "line-clamp-2 text-(length:--text-ui) leading-5 font-medium break-words text-dp-text",
  description: "text-(length:--text-ui) leading-5 text-pretty break-words text-dp-text-2 not-has-[span]:line-clamp-3",
  // Its words end on the toast's padding, as its mark starts on it: the room for the pointer reaches past.
  actionButton: cn(TEXT_ACTION, "-mr-1.5"),
  cancelButton: TEXT_ACTION,
  closeButton: cn(buttonVariants({ variant: "ghost", size: "icon-xs" }), "-my-0.5 -mr-1.5 text-dp-text-2 hover:text-dp-text"),
} as const

/** On a toast that waits for the person: the waiting edge (index.css), and its place kept when room runs out (AppToaster). */
export const TOAST_ASKS = "dp-toast-asks"

/** How long a toast that asks nothing stays, in ms: a title and a line read twice. It waits while the pointer or the keyboard is on the toasts. */
export const TOAST_MS = 6000

/**
 * The mark of a failure. It makes its toast an alert, so a screen reader says it at once and says it once: the toaster's own
 * region is polite, and the nearest live region is the one that speaks. Sonner draws the toast's element, so the role is
 * written on its words as the toast mounts, before the page is read out.
 */
function ErrorMark(props: ComponentProps<typeof OctagonXIcon>) {
  const alert = useCallback((mark: SVGSVGElement | null) => mark?.closest("[data-sonner-toast]")?.querySelector("[data-content]")?.setAttribute("role", "alert"), [])
  return <OctagonXIcon ref={alert} {...props} />
}

/** The app passes its theme (`AppToaster`): sonner follows the palette, light for calm, dark for the others. `dismissLabel` names the close. */
const Toaster = ({ style, dismissLabel, ...props }: ToasterProps & { dismissLabel?: string }) => {
  return (
    <Sonner
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className={cn("size-4", TOAST_TONES.success)} />,
        info: <InfoIcon className={cn("size-4", TOAST_TONES.info)} />,
        warning: <TriangleAlertIcon className={cn("size-4", TOAST_TONES.warning)} />,
        error: <ErrorMark className={cn("size-4", TOAST_TONES.error)} />,
        loading: <Loader2Icon className={cn("size-4 motion-safe:animate-spin", TOAST_TONES.loading)} />,
        close: <XIcon className="size-3.5" />,
      }}
      style={
        {
          "--normal-bg": "var(--dp-surface)",
          "--normal-text": "var(--dp-text)",
          "--normal-border": "var(--dp-line)",
          "--border-radius": "var(--radius-lg)",
          // The caller's own (AppToaster's width) on top.
          ...style,
        } as React.CSSProperties
      }
      duration={TOAST_MS}
      gap={8}
      toastOptions={{ classNames: TOAST_CLASSES, closeButtonAriaLabel: dismissLabel }}
      {...props}
    />
  )
}

export { Toaster }
