// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { keepChatWheel, wheelPixels } from "./chatWheel";

describe("wheelPixels", () => {
  it("takes pixels as they are, lines at 16px and pages as the conversation's height", () => {
    expect(wheelPixels(40, 0, 300)).toBe(40);
    expect(wheelPixels(-25, 0, 300)).toBe(-25);
    expect(wheelPixels(3, 1, 300)).toBe(48);
    expect(wheelPixels(-2, 1, 300)).toBe(-32);
    expect(wheelPixels(1, 2, 300)).toBe(300);
    expect(wheelPixels(0.5, 2, 300)).toBe(150);
  });
});

describe("keepChatWheel", () => {
  /**
   * #pixels stands for the canvas Excalidraw paints under an inactive node; #line for a line of the conversation, inside
   * the scroller. The scroller is 500px of conversation in a 100px box, unless `scrolls` says it has nothing to scroll.
   */
  function setup(scrolls = true) {
    document.body.innerHTML =
      '<div class="excalidraw"><div id="root"><div id="scroller"><p id="line">words</p></div></div><canvas id="pixels" class="excalidraw__canvas interactive"></canvas></div>';
    const container = document.querySelector<HTMLElement>(".excalidraw")!;
    const root = document.getElementById("root")!;
    const scroller = document.getElementById("scroller")!;
    // Where the chat is on screen; a pan moves it.
    const place = { left: 0, top: 0 };
    root.getBoundingClientRect = () => ({ left: place.left, top: place.top, right: place.left + 100, bottom: place.top + 100, width: 100, height: 100 }) as DOMRect;
    let scrollTop = 0;
    Object.defineProperties(scroller, {
      scrollHeight: { value: scrolls ? 500 : 100, configurable: true },
      clientHeight: { value: 100 },
      scrollTop: { get: () => scrollTop, set: (value: number) => void (scrollTop = value) },
    });
    // Stands in for Excalidraw's own handler: it pans when the wheel reaches it.
    const pan = vi.fn();
    container.addEventListener("wheel", () => pan());
    const scrolled = { current: scroller as HTMLElement | null };
    const stop = keepChatWheel(root, () => scrolled.current, container);
    const wheel = (target: Element, init: { clientX?: number; clientY?: number; deltaX?: number; deltaY?: number; deltaMode?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; time?: number } = {}) => {
      const { clientX = 10, clientY = 10, deltaX = 0, deltaY = 40, deltaMode = 0, ctrlKey = false, metaKey = false, shiftKey = false, time = 0 } = init;
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true });
      // happy-dom's WheelEvent drops the pointer, the modifiers and part of the deltas: set them as a browser's would have.
      Object.defineProperties(event, {
        clientX: { value: clientX },
        clientY: { value: clientY },
        deltaX: { value: deltaX },
        deltaY: { value: deltaY },
        deltaMode: { value: deltaMode },
        ctrlKey: { value: ctrlKey },
        metaKey: { value: metaKey },
        shiftKey: { value: shiftKey },
        timeStamp: { value: time },
      });
      target.dispatchEvent(event);
      return event;
    };
    return { container, root, scroller, place, pan, scrolled, stop, wheel, top: () => scrollTop };
  }

  it("scrolls the conversation, and the canvas does not pan, for a wheel over an inactive chat", () => {
    const { pan, wheel, top } = setup();
    const event = wheel(document.getElementById("pixels")!);
    expect(top()).toBe(40);
    expect(event.defaultPrevented).toBe(true);
    expect(pan).not.toHaveBeenCalled();
  });

  it("leaves the wheel to the canvas over a chat out of view, which keeps its box, and does not measure it", () => {
    const { root, scroller, pan, wheel, top } = setup();
    const measured = vi.fn(() => 500);
    Object.defineProperty(scroller, "scrollHeight", { get: measured, configurable: true });
    let seen = false;
    root.checkVisibility = () => seen;
    const event = wheel(document.getElementById("pixels")!);
    expect([top(), event.defaultPrevented, pan.mock.calls.length, measured.mock.calls.length]).toEqual([0, false, 1, 0]);
    seen = true;
    wheel(document.getElementById("pixels")!, { time: 5000 });
    expect([top(), pan.mock.calls.length]).toEqual([40, 1]);
  });

  it("counts a wheel in lines or pages as wheelPixels does", () => {
    const { wheel, top } = setup();
    wheel(document.getElementById("pixels")!, { deltaY: 3, deltaMode: 1 });
    expect(top()).toBe(48);
    wheel(document.getElementById("pixels")!, { deltaY: -1, deltaMode: 1, time: 1000 });
    expect(top()).toBe(32);
    wheel(document.getElementById("pixels")!, { deltaY: 1, deltaMode: 2, time: 2000 });
    expect(top()).toBe(132);
  });

  it("leaves a wheel beside the chat to the canvas", () => {
    const { pan, wheel, top } = setup();
    const event = wheel(document.getElementById("pixels")!, { clientX: 300, clientY: 10 });
    expect(top()).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    expect(pan).toHaveBeenCalledTimes(1);
  });

  it("leaves a zoom (ctrl or meta) and a horizontal pan (shift) to the canvas", () => {
    const { pan, wheel, top } = setup();
    const pixels = document.getElementById("pixels")!;
    const events = [wheel(pixels, { ctrlKey: true, time: 0 }), wheel(pixels, { metaKey: true, time: 1000 }), wheel(pixels, { shiftKey: true, time: 2000 })];
    expect(top()).toBe(0);
    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false, false]);
    expect(pan).toHaveBeenCalledTimes(3);
  });

  it("leaves a gesture that starts sideways to the canvas, and keeps it there as it goes on", () => {
    const { pan, wheel, top } = setup();
    const pixels = document.getElementById("pixels")!;
    const first = wheel(pixels, { deltaX: 60, deltaY: 10, time: 0 });
    // A trackpad's pan wanders up and down as it goes: it is still the canvas's.
    const second = wheel(pixels, { deltaX: 5, deltaY: 40, time: 20 });
    expect(top()).toBe(0);
    expect(first.defaultPrevented || second.defaultPrevented).toBe(false);
    expect(pan).toHaveBeenCalledTimes(2);
  });

  it("leaves the wheel to the canvas when the conversation has nothing to scroll", () => {
    const { pan, wheel, top } = setup(false);
    const event = wheel(document.getElementById("pixels")!);
    expect(top()).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    expect(pan).toHaveBeenCalledTimes(1);
  });

  it("leaves the wheel to the canvas while there is no conversation to scroll yet", () => {
    const { pan, scrolled, wheel } = setup();
    scrolled.current = null;
    const event = wheel(document.getElementById("pixels")!);
    expect(event.defaultPrevented).toBe(false);
    expect(pan).toHaveBeenCalledTimes(1);
  });

  it("keeps the canvas from a wheel inside the active chat, and lets the conversation scroll natively", () => {
    const { pan, wheel, top } = setup();
    const event = wheel(document.getElementById("line")!);
    // Stopped, so Excalidraw does not zoom or pan, but not prevented: the browser scrolls it, and the code adds nothing.
    expect(pan).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(top()).toBe(0);
  });

  it("takes a wheel whose target is in the chat even when the pointer is outside its box", () => {
    const { pan, wheel } = setup();
    wheel(document.getElementById("line")!, { clientX: 400, clientY: 400 });
    expect(pan).not.toHaveBeenCalled();
  });

  it("decides once per gesture: a chat that moves under a pointer that stays put does not catch the rest of a canvas pan", () => {
    const { pan, place, wheel, top } = setup();
    const pixels = document.getElementById("pixels")!;
    // The pan starts beside the chat, then carries it under the pointer.
    place.left = 300;
    wheel(pixels, { time: 0 });
    place.left = 0;
    const second = wheel(pixels, { time: 50 });
    expect(top()).toBe(0);
    expect(second.defaultPrevented).toBe(false);
    expect(pan).toHaveBeenCalledTimes(2);
    // After a pause it is a new gesture, over the chat now.
    wheel(pixels, { time: 1000 });
    expect(top()).toBe(40);
    expect(pan).toHaveBeenCalledTimes(2);
  });

  it("keeps a gesture it began, whatever the pointer's box does", () => {
    const { pan, place, wheel, top } = setup();
    const pixels = document.getElementById("pixels")!;
    wheel(pixels, { time: 0 });
    // The chat is panned away mid-gesture (momentum): the conversation still takes the rest of it.
    place.left = 300;
    wheel(pixels, { time: 50 });
    expect(top()).toBe(80);
    expect(pan).not.toHaveBeenCalled();
  });

  it("leaves a wheel somebody above it already handled", () => {
    const { wheel, top } = setup();
    // The document's capture listener runs before the canvas container's.
    const handled = (event: Event) => event.preventDefault();
    document.addEventListener("wheel", handled, { capture: true });
    try {
      wheel(document.getElementById("pixels")!);
    } finally {
      document.removeEventListener("wheel", handled, { capture: true });
    }
    expect(top()).toBe(0);
  });

  it("stops listening when it is told to", () => {
    const { pan, stop, wheel, top } = setup();
    stop();
    const event = wheel(document.getElementById("pixels")!);
    expect(top()).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    expect(pan).toHaveBeenCalledTimes(1);
  });

  /** Over the field: #asks holds #choices, 300px in a 60px box, under the pointer at y 60 to 90. */
  function withQuestion(kit: ReturnType<typeof setup>) {
    kit.root.insertAdjacentHTML("beforeend", '<div id="asks" data-chat-asks=""><div id="choices" style="overflow-y: auto"><label id="choice">A</label></div></div>');
    const choices = document.getElementById("choices")!;
    let scrollTop = 0;
    Object.defineProperties(choices, { scrollHeight: { value: 300 }, clientHeight: { value: 60 }, scrollTop: { get: () => scrollTop, set: (value: number) => void (scrollTop = Math.max(0, Math.min(240, value))) } });
    const box = () => ({ left: 0, top: 60, right: 100, bottom: 90, width: 100, height: 30 }) as DOMRect;
    choices.getBoundingClientRect = box;
    document.getElementById("asks")!.getBoundingClientRect = box;
    return () => scrollTop;
  }

  it("scrolls a question's choices under the pointer, not the conversation nor the canvas, in an inactive chat", () => {
    const kit = setup();
    const choices = withQuestion(kit);
    kit.wheel(document.getElementById("pixels")!, { clientY: 70 });
    expect(choices()).toBe(40);
    // At their end the conversation behind does not take over.
    kit.wheel(document.getElementById("pixels")!, { clientY: 70, deltaY: 900, time: 20 });
    kit.wheel(document.getElementById("pixels")!, { clientY: 70, time: 40 });
    expect(choices()).toBe(240);
    expect(kit.top()).toBe(0);
    expect(kit.pan).not.toHaveBeenCalled();
  });

  it("leaves them to the browser in the active chat, and scrolls them even when the conversation has nothing to scroll", () => {
    const kit = setup(false);
    const choices = withQuestion(kit);
    const event = kit.wheel(document.getElementById("choice")!, { clientY: 70 });
    expect(event.defaultPrevented).toBe(false);
    expect(kit.pan).not.toHaveBeenCalled();
    kit.wheel(document.getElementById("pixels")!, { clientY: 70, time: 5000 });
    expect(choices()).toBe(40);
  });

  it("still scrolls the conversation above a question", () => {
    const kit = setup();
    const choices = withQuestion(kit);
    kit.wheel(document.getElementById("pixels")!, { clientY: 20 });
    expect(kit.top()).toBe(40);
    expect(choices()).toBe(0);
  });

  /** The message field, y 60 to 90, with a long draft; its list of commands over the conversation, y 10 to 60. */
  function withField(kit: ReturnType<typeof setup>) {
    kit.root.insertAdjacentHTML("beforeend", '<div id="box" data-takes-files=""><div id="list" data-chat-commands="" style="overflow-y: auto"><p id="command">/compact</p></div><textarea id="field" style="overflow-y: auto"></textarea></div>');
    const scrolls = (id: string, top: number, bottom: number) => {
      const element = document.getElementById(id)!;
      let scrollTop = 0;
      Object.defineProperties(element, { scrollHeight: { value: 300 }, clientHeight: { value: 50 }, scrollTop: { get: () => scrollTop, set: (value: number) => void (scrollTop = value) } });
      element.getBoundingClientRect = () => ({ left: 0, top, right: 100, bottom, width: 100, height: bottom - top }) as DOMRect;
      return () => scrollTop;
    };
    document.getElementById("box")!.getBoundingClientRect = () => ({ left: 0, top: 60, right: 100, bottom: 95, width: 100, height: 35 }) as DOMRect;
    return { field: scrolls("field", 60, 90), list: scrolls("list", 10, 60) };
  }

  it("scrolls a long draft under the pointer, and the list over the conversation, not the conversation", () => {
    const kit = setup();
    const { field, list } = withField(kit);
    kit.wheel(document.getElementById("pixels")!, { clientY: 70 });
    kit.wheel(document.getElementById("pixels")!, { clientY: 30, time: 5000 });
    expect([field(), list(), kit.top()]).toEqual([40, 40, 0]);
    // In the active chat the browser scrolls them itself.
    const over = ["field", "command"].map((id, i) => kit.wheel(document.getElementById(id)!, { clientY: i ? 30 : 70, time: 10_000 * (i + 1) }).defaultPrevented);
    expect(over).toEqual([false, false]);
    expect(kit.pan).not.toHaveBeenCalled();
  });
});
