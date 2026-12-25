import { createElement, lazy, useState, type ComponentProps, type ComponentType } from "react";

/*
 * A screen loaded on its own, and fetched ahead once the app is at rest. `React.lazy` alone makes its first opening wait
 * about 300 ms whatever the chunk takes (React holds a shown fallback that long), even when `import()` was already called:
 * it suspends on its first render all the same. So a screen whose code is here is drawn as itself, with no `lazy`.
 */

/** How long after the start the fetching begins: past the first canvas and the chats asking for the engine. */
export const SETTLE = 1500;
/** The longest one screen waits for an idle moment. */
const IDLE_LIMIT = 5000;

const waiting: (() => Promise<unknown>)[] = [];

/**
 * `load`'s component, behind a `Suspense` as a lazy one is: it suspends only when opened before its code is here. A fetch
 * ahead that fails says nothing and the opening fetches anew; one that fails at the opening throws there, as `lazy` does.
 */
// `any` as in `lazy`'s own signature: each screen keeps the props it declares.
export function lazyAhead<C extends ComponentType<any>>(load: () => Promise<{ default: C }>): ComponentType<ComponentProps<C>> {
  let ready: C | undefined;
  let fetching: Promise<{ default: C }> | undefined;
  const fetch = () =>
    (fetching ??= load().then(
      (module) => {
        ready = module.default;
        return module;
      },
      (error: unknown) => {
        fetching = undefined;
        throw error;
      },
    ));
  // Made by the first opening that finds no code, never by the fetch ahead: `lazy` keeps a failure for good.
  let late: ComponentType<any> | undefined;
  waiting.push(fetch);
  return function Ahead(props: ComponentProps<C>) {
    // Chosen once: code that arrives while it is open must not swap the component and lose what the screen holds.
    const [Screen] = useState(() => (ready ?? (late ??= lazy(fetch))) as ComponentType<ComponentProps<C>>);
    return createElement(Screen, props);
  };
}

function whenAtRest(run: () => void) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: IDLE_LIMIT });
  else setTimeout(run);
}

/** Fetches every screen made with `lazyAhead`, one per idle moment, so that none of it stands in the way of a press. */
export function fetchScreensAhead(settle = SETTLE): void {
  const rest = [...waiting];
  const next = () => {
    const fetch = rest.shift();
    if (!fetch) return;
    whenAtRest(() => void fetch().catch((error: unknown) => console.warn("a screen was not fetched ahead", error)).finally(next));
  };
  setTimeout(next, settle);
}
