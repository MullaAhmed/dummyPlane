import { defineComponent } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { createContext, useContext, type CSSProperties, type ReactNode } from "react";

/**
 * `Stack(children, direction?, gap?, align?, justify?, wrap?)`, the kit's own
 * signature and schema (stored programs are positional), drawn here so that an
 * output has a rhythm the kit's flex box cannot give it:
 *
 * - the **root** Stack is the page: its sections stand a section's gap apart
 *   (18 px, `--dp-out-section`), whatever gap the agent left at its default, so
 *   the verdict, the figures and the table read as three things and not one
 *   list at 12 px;
 * - a Stack **of figures only** is a strip of stat tiles (`.dp-stats`), laid
 *   out by the strip, not by the agent's gap: equal air, a hairline between
 *   tiles, a tile with a long note taking the room it needs;
 * - any other Stack is the kit's flex box, with a class to style it by.
 */

const kit = openuiLibrary.components.Stack;

const GAP: Record<string, string> = {
  none: "0",
  xs: "var(--openui-space-xs)",
  s: "var(--openui-space-s)",
  m: "var(--openui-space-m)",
  l: "var(--openui-space-l)",
  xl: "var(--openui-space-xl)",
  "2xl": "var(--openui-space-2xl)",
};
const ALIGN: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch", baseline: "baseline" };
const JUSTIFY: Record<string, string> = { start: "flex-start", center: "center", end: "flex-end", between: "space-between", around: "space-around", evenly: "space-evenly" };
/** The gaps a root Stack keeps as written: they are a section's gap or more. */
const WIDE = new Set(["l", "xl", "2xl"]);

export const FIGURES: ReadonlySet<string> = new Set(["MetricIndicatorInline", "MetricIndicatorWithStrikethrough"]);
const isFigure = (value: unknown) => typeof value === "object" && value !== null && FIGURES.has((value as { typeName?: string }).typeName ?? "");

/** Whether a Stack stands inside another: the outermost is the output's page. */
const Nested = createContext(false);

interface StackProps {
  children?: unknown;
  direction?: unknown;
  gap?: unknown;
  align?: unknown;
  justify?: unknown;
  wrap?: unknown;
}

export function StackView({ props, renderNode }: { props: StackProps; renderNode: (value: unknown) => ReactNode }) {
  const nested = useContext(Nested);
  const children = Array.isArray(props.children) ? props.children : [];
  if (children.length > 0 && children.every(isFigure)) {
    return (
      <div className="dp-stats" data-count={children.length}>
        <div className="dp-stats-row">{renderNode(props.children)}</div>
      </div>
    );
  }
  const row = props.direction === "row";
  const gap = typeof props.gap === "string" ? props.gap : "";
  const justify = props.wrap && props.justify === "between" ? "start" : String(props.justify ?? "");
  const style: CSSProperties = {
    display: "flex",
    flexDirection: row ? "row" : "column",
    gap: !nested && !row && !WIDE.has(gap) ? "var(--dp-out-section)" : (GAP[gap] ?? GAP.m),
    alignItems: ALIGN[String(props.align ?? "")],
    justifyContent: JUSTIFY[justify],
    flexWrap: props.wrap ? "wrap" : undefined,
  };
  return (
    <Nested.Provider value>
      <div className={`dp-stack ${row ? "dp-stack-row" : "dp-stack-col"}${nested ? "" : " dp-root"}`} style={style}>
        {renderNode(props.children)}
      </div>
    </Nested.Provider>
  );
}

export const Stack = defineComponent({
  name: "Stack",
  description: kit.description,
  // The kit's own schema, the same object: the library knows a component by it.
  props: kit.props,
  component: ({ props, renderNode }) => <StackView props={props as StackProps} renderNode={renderNode} />,
});
