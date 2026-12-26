// dummyPlane override of apps/web/src/components/T3Wordmark.tsx: dummyPlane's pixel mark (src/shell/Logo.tsx) where the
// client drew upstream's wordmark. The export keeps its upstream name, which its importers use.
import type { SVGProps } from "react";

const PIXELS: ReadonlyArray<readonly [number, number]> = [
  [16, 25], [16, 29],
  [4, 33], [8, 33], [12, 33], [16, 33],
  [0, 37], [16, 37],
  [0, 41], [16, 41],
  [0, 45], [16, 45],
  [4, 49], [8, 49], [12, 49], [16, 49],
];

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="-4 25 28 28" xmlns="http://www.w3.org/2000/svg" aria-label="dummyPlane">
      {PIXELS.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="4" height="4" fill="currentColor" />
      ))}
    </svg>
  );
}
