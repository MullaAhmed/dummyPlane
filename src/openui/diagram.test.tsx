// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canDraw, pictureOf } from "./diagramPicture";
import { Markdown } from "./plainParts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const parse = vi.hoisted(() => vi.fn());
vi.mock("@excalidraw/mermaid-to-excalidraw", () => ({ parseMermaidToExcalidraw: parse }));
vi.mock("@excalidraw/excalidraw", () => ({
  convertToExcalidrawElements: (all: unknown[]) => all,
  exportToSvg: async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.defineProperties(svg, { width: { value: { baseVal: { value: 200 } } }, height: { value: { baseVal: { value: 80 } } } });
    svg.textContent = "Start";
    return svg;
  },
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  parse.mockReset().mockResolvedValue({ elements: [{ type: "rectangle", link: "https://x.dev" }] });
  vi.stubGlobal("XMLSerializer", class { serializeToString = (node: Element) => `<svg>${node.textContent}</svg>`; });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const draw = (text: string) => act(async () => root.render(<Markdown text={text} />));
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

describe("a Mermaid block", () => {
  it("is drawn as a picture once it is whole", async () => {
    await draw("```mermaid\ngraph TD; A-->B");
    await settled();
    expect(parse).not.toHaveBeenCalled();
    expect(host.querySelector("pre")!.textContent).toContain("A-->B");
    await draw("```mermaid\ngraph TD; A-->B\n```");
    await settled();
    const picture = host.querySelector("img")!;
    expect(picture.src).toMatch(/^data:image\/svg\+xml/);
    expect(picture.alt).toContain("A-->B");
    expect(host.querySelector("pre")).toBeNull();
  });

  it("stays its source when it cannot be drawn", async () => {
    parse.mockRejectedValue(new Error("Parse error"));
    await draw("```mermaid\nnot a diagram\n```");
    await settled();
    expect(host.querySelector("pre")!.textContent).toBe("not a diagram");
  });

  it("is laid out once for each theme, however often it is drawn", async () => {
    await pictureOf("graph TD; once", "dark");
    await pictureOf("graph TD; once", "dark");
    expect(parse).toHaveBeenCalledOnce();
  });

  it("is never laid out when it could fetch something, bring HTML or set Mermaid up anew", () => {
    for (const source of [
      'graph TD; A@{ img: "https://x.dev/a.png" }',
      'graph TD; A["<img src=x onerror=alert(1)>"]',
      'graph TD; A["<<img src=x>>"]',
      'graph TD; A["![x](a.png)"]',
      '%%{init: {"themeCSS": "a{}"}}%%\ngraph TD; A-->B',
      "---\nconfig:\n  themeCSS: a\n---\ngraph TD; A-->B",
      "graph TD; A-->B; style A fill:url (x)",
      `graph TD; ${"A-->B;".repeat(1_000)}`,
    ])
      expect(canDraw(source), source.slice(0, 60)).toBe(false);
    for (const source of ["graph TD; A[One<br/>two]-->B{x < 3}; style A fill:#f9f;", "sequenceDiagram\n  A->>B: Hi\n  B-->>A: Yes", "classDiagram\n  class Shape {\n    <<interface>>\n  }\n  Shape <|-- Circle", "graph LR; A --- B; A <--> C"]) expect(canDraw(source), source).toBe(true);
  });
});
