import { act } from "react";

/** What the app's hint says once the pointer rests on `control`; "" when it has none. For tests. */
export async function hintOf(control: Element): Promise<string> {
  const point = (type: string) => act(async () => void control.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" })));
  await point("pointermove");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 450)));
  const said = document.querySelector('[role="tooltip"]')?.textContent ?? "";
  // React makes its leave from `pointerout`: without it the trigger would not open a second time.
  await point("pointerout");
  // Radix holds the next hint back while the pointer may still be on its way into this one: a press ends that.
  await act(async () => void document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true })));
  return said;
}
