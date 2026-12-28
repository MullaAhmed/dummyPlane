// The grips of the details card are one Tab stop (the ThreadDetailsBlocks.tsx patch): Up and Down go from one to the next.
// While one is being moved by the keyboard, the arrows are the move's.

interface Press {
  key: string;
  currentTarget: EventTarget | null;
  preventDefault: () => void;
}

export function gripKey(event: Press) {
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  const grip = event.currentTarget as HTMLElement;
  if (step === 0 || grip.hasAttribute("data-dragging")) return;
  const grips = [...grip.ownerDocument.querySelectorAll<HTMLElement>("[data-dp-grip]")];
  const next = grips[grips.indexOf(grip) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}
