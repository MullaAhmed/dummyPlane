export interface BranchRef {
  name: string;
  isDefault: boolean;
}

/** What a new worktree starts from: the picked branch, else the project's default one, else `main` or `master`. */
export function baseBranchFor(picked: string, refs: readonly BranchRef[]): string {
  // ASCII blanks only: a branch's name may hold any other space.
  const trimmed = picked.replace(/^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g, "");
  if (trimmed) return trimmed;
  const found = refs.find((ref) => ref.isDefault) ?? ["main", "master"].flatMap((name) => refs.filter((ref) => ref.name === name || ref.name === `origin/${name}`))[0];
  return found?.name ?? "main";
}
