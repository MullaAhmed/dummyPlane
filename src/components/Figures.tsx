/**
 * A line of words with figures in it ("3 · 1 working", "11 min"): the digits in the mono face, tabular so a column
 * of them lines up, the words around them in the interface's own. Mono is for figures and code, never for the
 * words that follow a number (docs/design-system.md, Type).
 */
export function Figures({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\d+(?:[.,]\d+)?)/).map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className="font-mono tabular-nums">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}
