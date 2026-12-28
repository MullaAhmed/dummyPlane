// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { gripKey } from "./grips";

describe("the details card's grips, one Tab stop", () => {
  it("are gone between with Up and Down, but not while one is moved", () => {
    document.body.innerHTML = '<button data-dp-grip></button><button data-dp-grip tabindex="-1"></button>';
    const [first, second] = document.querySelectorAll("button");
    const press = (key: string, currentTarget: HTMLElement) => gripKey({ key, currentTarget, preventDefault: vi.fn() });
    first.focus();
    press("ArrowDown", first);
    expect(document.activeElement).toBe(second);
    press("ArrowUp", second);
    expect(document.activeElement).toBe(first);
    first.setAttribute("data-dragging", "true");
    press("ArrowDown", first);
    expect(document.activeElement).toBe(first);
  });
});
