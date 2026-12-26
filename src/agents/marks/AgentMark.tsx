import { useId, type ReactElement, type SVGProps } from "react";
import { Bot, SquareCode, Terminal, type LucideIcon } from "lucide-react";
import { usePalette } from "@/app/theme";
import type { AgentId } from "@/ipc/pty";
import { MARKS } from "./paths";

/**
 * `auto`: the vendor's colour where it reads on the page (3:1, WCAG 1.4.11), else the vendor's single-colour mark in the ink.
 * `brand` and `ink` force one of the two.
 */
export type MarkTone = "auto" | "brand" | "ink";

/** What a mark is drawn with where its CLI has none of its own: a plain glyph, in the ink. */
const GLYPHS: Partial<Record<AgentId, LucideIcon>> = { aider: Bot, shell: Terminal, custom: SquareCode };

export type AgentMarkProps = { agent: AgentId; tone?: MarkTone } & Omit<SVGProps<SVGSVGElement>, "viewBox" | "children" | "ref">;

/**
 * The mark of an agent's CLI: the vendor's own logo, unaltered, in its colour or in the ink, at the size its `className`
 * gives (`size-4` in rows, `size-5` on cards). It replaces the Lucide icons that stood for brands. Decorative: it sits
 * beside the CLI's name, or its tooltip carries it.
 */
export function AgentMark({ agent, tone = "auto", ...props }: AgentMarkProps) {
  const palette = usePalette();
  // Each mark's own: under one id, all are drawn with the first one's gradients, and with none where that one is not drawn (a covered canvas).
  const own = useId().replace(/\W/g, "_");
  const spec = MARKS[agent];
  if (!spec) {
    const Glyph = GLYPHS[agent] ?? Terminal;
    return <Glyph aria-hidden {...props} />;
  }
  const brand = spec.brand !== null && (tone === "brand" || (tone === "auto" && spec.brandOn.includes(palette)));
  return (
    <svg viewBox={spec.viewBox} aria-hidden data-agent-mark={agent} data-tone={brand ? "brand" : "ink"} xmlns="http://www.w3.org/2000/svg" {...props}>
      {brand &&
        spec.gradients?.map((g) => (
          <defs key={g.id}>
            <linearGradient id={`${g.id}${own}`} gradientUnits="userSpaceOnUse" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2}>
              {g.stops.map((stop) => (
                <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} stopOpacity={stop.opacity} />
              ))}
            </linearGradient>
          </defs>
        ))}
      {spec.paths.map((path, i) => (
        // Only the first path is drawn in the ink: the others are the colour's gradients, laid over it.
        <path key={i} d={path.d} fill={brand ? (path.fill?.replace(/^url\(#(.+)\)$/, `url(#$1${own})`) ?? spec.brand!) : "currentColor"} display={!brand && i > 0 ? "none" : undefined} />
      ))}
    </svg>
  );
}

/** What the rows, menus and headers draw for an agent: a component taking a `className`, as a Lucide icon does. */
export interface AgentIconComponent {
  (props: Omit<AgentMarkProps, "agent">): ReactElement;
  displayName?: string;
}

/** The mark of one agent as a component, which is what `AGENTS[id].Icon` is. */
export function markFor(agent: AgentId): AgentIconComponent {
  const Mark: AgentIconComponent = (props) => <AgentMark agent={agent} {...props} />;
  Mark.displayName = `AgentMark(${agent})`;
  return Mark;
}
