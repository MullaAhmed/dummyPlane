import * as React from "react"
import { cn } from "@/lib/utils"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"
import { useMessages } from "@/i18n"
import { componentsMessages } from "@/components/messages"
import { closeAutoFocusTo, RememberOpener } from "@/lib/focusReturn"
import { originFrom, placeDialog, recentPress } from "@/lib/nearPress"
import { portalHost } from "./portalHost"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" container={portalHost()} {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 transition-[opacity,scale,translate] duration-(--dp-dur) ease-(--dp-ease-out) data-closed:duration-(--dp-dur-fast) data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * A small dialog a button opened stands beside that button (lib/nearPress.ts, `placeDialog`). A large one, one that would
 * cover its button, and one a shortcut, a command or an agent opened stay in the window's middle. Rendered in the content, it moves it and draws nothing.
 */
function StandByButton() {
  const [press] = React.useState(() => recentPress())
  const mark = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const box = mark.current?.parentElement
    if (!box || !press) return
    const place = () => {
      const at = placeDialog(press.box, { width: box.offsetWidth, height: box.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
      // The move from the centre is not one to watch. With no place beside, the classes centre it.
      box.style.transitionProperty = at ? "opacity, scale" : ""
      box.style.translate = at ? "none" : ""
      box.style.left = at ? `${at.left}px` : ""
      box.style.top = at ? `${at.top}px` : ""
      box.style.transformOrigin = at ? originFrom(press.box, at) : ""
    }
    place()
    // Content that grows once read (a list, an error) stays in the window.
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place)
    watch?.observe(box)
    window.addEventListener("resize", place)
    return () => {
      watch?.disconnect()
      window.removeEventListener("resize", place)
    }
  }, [press])
  return press ? <span ref={mark} hidden /> : null
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  centred = false,
  instant = false,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /** Always in the window's middle: a picture enlarged, which wants the whole of it. */
  centred?: boolean
  /** A command opened it (the palette, a shortcut): it and its scrim show and leave at once (`data-instant`). */
  instant?: boolean
}) {
  const t = useMessages(componentsMessages)
  // A dialog a command, a shortcut or a menu item opened has no trigger of its own: closing gives the keyboard back to
  // what had it when it opened (the row, the menu's button, the element the palette was opened from).
  const opener = React.useRef<HTMLElement | null>(null)
  return (
    <DialogPortal>
      <DialogOverlay data-instant={instant ? "" : undefined} />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-instant={instant ? "" : undefined}
        // The header leaves the close button its corner (DialogHeader reads it).
        data-close-button={showCloseButton ? "" : undefined}
        className={cn(
          // Never taller than the window less the title bar: OVERLAY_TOP (46 px) above and below when centred (a button
          // that opened it moves it beside itself, StandByButton), so it starts under the title bar. Past that height a dialog with a DialogBody becomes a column whose body scrolls between
          // its header and its footer; one without scrolls whole, so its title and its buttons stay reachable.
          // One column as wide as the dialog: left to itself it grows to the longest line it may not wrap, and the buttons
          // at a row's end leave the dialog with it.
          "fixed top-1/2 left-1/2 z-50 grid grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-120px)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto p-4 text-sm text-dp-text transition-[opacity,scale,translate] duration-(--dp-dur) ease-(--dp-ease-out) data-closed:duration-(--dp-dur-fast) outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          "has-data-[slot=dialog-body]:flex has-data-[slot=dialog-body]:flex-col",
          className
        )}
        {...props}
        onCloseAutoFocus={closeAutoFocusTo(opener, onCloseAutoFocus)}
      >
        <RememberOpener into={opener} />
        {!centred && <StandByButton />}
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-2 right-2"
              size="icon-sm"
            >
              <XIcon
              />
              <span className="sr-only">{t.dialogClose}</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      // Beside the close button (28 px at 8 px from the corner), a long title wraps before it, never under it.
      className={cn("flex flex-col gap-2 in-data-close-button:pr-8", className)}
      {...props}
    />
  )
}

/**
 * What scrolls in a tall dialog: between the header and the footer, which stay in view. Its 16 px sides reach the
 * dialog's edges and 2 px above and below give a focus ring at the edge of a field room the scroll would clip.
 */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-body" className={cn("-mx-4 -my-0.5 min-h-0 overflow-y-auto px-4 py-0.5", className)} {...props} />
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  const t = useMessages(componentsMessages)
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t border-dp-line bg-dp-hover p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">{t.dialogClose}</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-snug font-medium break-words",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-dp-text-2 *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-dp-text",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
