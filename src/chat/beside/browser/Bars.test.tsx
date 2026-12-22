// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ViewportSetting } from "@/engine/browser/devices";
import type { BrowserTab } from "@/engine/browser/tabs";
import { Toolbar, viewportFor } from "./Bars";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tab = (viewport?: ViewportSetting) =>
  ({ threadId: "t", tabId: "a", navStatus: { _tag: "Success", url: "http://localhost:1/" }, canGoBack: false, canGoForward: false, runtime: "server", updatedAt: "1", viewport }) as unknown as BrowserTab;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const shown = (viewport?: ViewportSetting) => {
  act(() =>
    root.render(
      <TooltipProvider>
        <Toolbar tab={tab(viewport)} locked={false} page={{ width: 739, height: 738 }} onAddress={() => {}} onHistory={() => {}} onReload={() => {}} onViewport={() => {}} />
      </TooltipProvider>,
    ),
  );
  return host.querySelector<HTMLElement>('[aria-label="Size"]')!.textContent;
};

describe("the size picker", () => {
  it("names the size a tab is at: Fit, a laptop by its figures, a phone by its name, else Custom", () => {
    expect(shown({ _tag: "fill" })).toBe("Fit");
    expect(shown({ _tag: "freeform", width: 1470, height: 956 })).toBe("MacBook Air 13″");
    expect(shown({ _tag: "preset", presetId: "iphone-se", width: 375, height: 667 })).toBe("iPhone SE");
    expect(shown({ _tag: "freeform", width: 1001, height: 700 })).toBe("Custom");
    expect(shown({ _tag: "preset", presetId: "nest-hub", width: 1024, height: 600 })).toBe("Custom");
  });

  it("sets a laptop as a size of one's own and a phone by its name", () => {
    expect(viewportFor("fit")).toEqual({ _tag: "fill" });
    expect(viewportFor("macbook-pro-16")).toEqual({ _tag: "freeform", width: 1728, height: 1117 });
    expect(viewportFor("iphone-se")).toEqual({ _tag: "preset", presetId: "iphone-se", width: 375, height: 667 });
    expect(viewportFor("custom")).toBeNull();
  });
});
