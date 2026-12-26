// @vitest-environment node
import { describe, expect, it } from "vitest";
import { scopeCss } from "./scope-css.mjs";

const flat = (css: string) => scopeCss(css).replace(/\s+/g, " ").replace(/ ?([{}]) ?/g, "$1").trim();

describe("the outputs' stylesheet reaches nothing of the chat page", () => {
  it("holds every rule under its root, at the weight it had, in one layer", () => {
    expect(flat(".flex{display:flex}")).toBe("@layer dp-page-outputs{:where(.dp-outputs) .flex{display:flex}}");
    expect(flat("@layer base{*{margin:0}@media (width > 1px){a:hover,b{color:red}}}")).toBe(
      "@layer dp-page-outputs{@layer base{.dp-outputs, :where(.dp-outputs) *{margin:0}@media (width > 1px){:where(.dp-outputs) a:hover,:where(.dp-outputs) b{color:red}}}}",
    );
  });

  it("says of its root what the app's sheet says of the page's", () => {
    expect(flat(':root[data-palette="calm"],:host{--dp-text:#000}')).toContain('.dp-outputs[data-palette="calm"],.dp-outputs{--dp-text:#000}');
    expect(flat("html{color:red}body{color:blue}")).toContain(".dp-outputs{color:red}.dp-outputs{color:blue}");
    expect(flat(".body{color:red}")).toContain(":where(.dp-outputs) .body{");
  });

  it("leaves nested rules to their parent, and gives its animations names of their own", () => {
    expect(flat(".a{&:hover{color:red}}")).toContain(":where(.dp-outputs) .a{&:hover{color:red}}");
    const css = flat("@keyframes enter{from{opacity:0}}.x{animation:enter 1s ease}:root{--animate-in:enter 2s}.enter{color:red}");
    expect(css).toContain("@keyframes dp-enter{from{opacity:0}}");
    expect(css).toContain("animation:dp-enter 1s ease");
    expect(css).toContain("--animate-in:dp-enter 2s");
    expect(css).toContain(":where(.dp-outputs) .enter{color:red}");
  });

  it("keeps fonts and registered properties the document's", () => {
    expect(flat('@font-face{font-family:"Inter"}@property --x{syntax:"*";inherits:false}.a{color:red}')).toMatch(/^@font-face\{.*\} ?@property --x\{.*\} ?@layer dp-page-outputs/);
  });
});
