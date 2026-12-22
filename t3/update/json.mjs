/**
 * A JSON file rewritten with only its changed values replaced in its own text, so its layout (one-line arrays,
 * key order) stays as a person wrote it. Falls back to plain formatting when the shape changed.
 */
export function patchJsonText(text, before, after) {
  const leaves = (v, at = []) => (v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => leaves(x, [...at, k])) : [[at, v]]);
  const a = leaves(before);
  const b = leaves(after);
  const plain = `${JSON.stringify(after, null, 2)}\n`;
  if (a.length !== b.length || a.some(([p], i) => p.join("\0") !== b[i][0].join("\0"))) return plain;
  let out = text;
  let cursor = 0;
  for (let i = 0; i < a.length; i++) {
    const [p, from] = a[i];
    const to = b[i][1];
    const key = p.at(-1);
    const inArray = /^\d+$/.test(key);
    const as = (v) => (inArray ? JSON.stringify(v) : `${JSON.stringify(key)}: ${JSON.stringify(v)}`);
    const at = out.indexOf(as(from), cursor);
    if (at === -1) return plain;
    const repl = as(to);
    out = out.slice(0, at) + repl + out.slice(at + as(from).length);
    cursor = at + repl.length;
  }
  return JSON.stringify(JSON.parse(out)) === JSON.stringify(after) ? out : plain;
}
