/** The branch a new worktree goes on, from the words a person or a chat's title gave. */

const MAX = 64;

/** Missions' own branches: their clean-up takes any of them for a past mission's. */
const MISSIONS = "dummyplane";

function clean(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9/_-]+/g, "-")
    .replace(/\/+/g, "/")
    .replace(/-+/g, "-")
    .replace(/^[/_-]+|[/_-]+$/g, "")
    .slice(0, MAX)
    .replace(/[/_-]+$/g, "");
}

/** The prefix keeps its capitals: it is a person's or a team's name. */
function cleanPrefix(prefix: string): string {
  return prefix
    .split("/")
    .map((part) =>
      part
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean)
    .join("/");
}

const outsideMissions = (name: string) => name.replace(new RegExp(`^(${MISSIONS}/)+`, "i"), "");

/**
 * `name` as a branch git takes and no branch of `existing` stands in the way of, whatever the case: a number is added to
 * the part that collides. A branch cannot be both a name and a folder of names.
 */
export function branchFor(name: string, { existing, prefix = "" }: { existing: readonly string[]; prefix?: string }): string {
  const fragment = clean(name) || "update";
  const lead = cleanPrefix(prefix);
  const wanted = outsideMissions(!lead || fragment.startsWith(`${lead.toLowerCase()}/`) ? fragment : `${lead}/${fragment}`);
  // The missions' folder stands whether or not one has a branch yet.
  const taken = [...existing, `${MISSIONS}/*`].map((branch) => branch.toLowerCase());
  const names = new Set(taken);
  const parts = wanted.split("/");
  let made = "";
  for (const [index, part] of parts.entries()) {
    const base = made ? `${made}/${part}` : part;
    const last = index === parts.length - 1;
    const blocked = (candidate: string) => names.has(candidate) || (last && taken.some((other) => other.startsWith(`${candidate}/`)));
    let candidate = base;
    for (let n = 2; blocked(candidate.toLowerCase()); n += 1) candidate = `${base}-${n}`;
    made = candidate;
  }
  return made;
}
