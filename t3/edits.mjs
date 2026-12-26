// Our patches on upstream's files are edits: [find, replace] pairs, each find present exactly once in the upstream file.
// The build applies them as it reads a module (t3/vite.config.ts); an update re-applies them on the new release's
// file (t3/update/merge.mjs `reapplyEdits`). One rule for both.

/**
 * `code` with `edits` made in order. `{ ok: false, find, index }` names the first edit whose find is not there exactly
 * once (gone, or there twice).
 */
export function applyEdits(code, edits) {
  let out = code;
  for (const [index, [find, replace]] of edits.entries()) {
    const at = out.indexOf(find);
    if (at === -1 || out.indexOf(find, at + 1) !== -1) return { ok: false, find, index, twice: at !== -1 };
    out = out.slice(0, at) + replace + out.slice(at + find.length);
  }
  return { ok: true, code: out };
}

/** Each edit checked alone on `code`: the indexes of those whose find is not there exactly once. */
export function editsThatNoLongerFit(code, edits) {
  return edits.flatMap(([find], index) => {
    const at = code.indexOf(find);
    return at === -1 || code.indexOf(find, at + 1) !== -1 ? [{ index, find, twice: at !== -1 }] : [];
  });
}
