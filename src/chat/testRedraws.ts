/**
 * Counts which components React draws again, for tests of how much work a change makes: by count, never by the clock,
 * which a busy PC makes wrong. Import it first in a test file: it must be there before React is loaded.
 */
interface Fiber {
  tag: number;
  type: unknown;
  flags: number;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
}

/** Function, class, forwardRef and simple memo components, by React's own tags; what another memo holds is one of them below it. */
const COMPONENT = new Set([0, 1, 11, 15]);
/** React's mark of a component that ran in this commit, the one its DevTools read. */
const RAN = 1;

let drawn: Record<string, number> | null = null;

function nameOf(type: unknown): string {
  if (typeof type === "function") return type.name || "Anonymous";
  const inner = type as { type?: unknown; render?: unknown } | null;
  return inner?.type || inner?.render ? nameOf(inner.type ?? inner.render) : "?";
}

function walk(first: Fiber | null, fresh: boolean) {
  for (let fiber = first; fiber; fiber = fiber.sibling) {
    const before = fresh ? null : fiber.alternate;
    if (drawn && COMPONENT.has(fiber.tag) && (before === null || (fiber.flags & RAN) !== 0)) {
      const name = nameOf(fiber.type);
      drawn[name] = (drawn[name] ?? 0) + 1;
    }
    // The same children as before: React did not look below.
    if (fiber.child && (before === null || fiber.child !== before.child)) walk(fiber.child, before === null);
  }
}

(globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown }).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
  supportsFiber: true,
  renderers: new Map(),
  checkDCE: () => undefined,
  inject: () => 1,
  onCommitFiberUnmount: () => undefined,
  onPostCommitFiberRoot: () => undefined,
  onCommitFiberRoot: (_id: number, root: { current: Fiber }) => {
    if (drawn) walk(root.current, root.current.alternate === null);
  },
};

/** How many times each component is drawn while `run` goes on, by its name. */
export async function redraws(run: () => Promise<unknown>): Promise<Record<string, number>> {
  drawn = {};
  try {
    await run();
    return drawn;
  } finally {
    drawn = null;
  }
}
