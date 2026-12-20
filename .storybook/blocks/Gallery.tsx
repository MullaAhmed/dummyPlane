import { useEffect, useMemo, useState } from "react";
import { SELECT_STORY } from "storybook/internal/core-events";
import { addons } from "storybook/preview-api";
import { usePalette, type ThemeChoice } from "@/app/theme";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface Entry {
  id: string;
  type: "story" | "docs";
  title: string;
  name: string;
  /** `off-screen`: the app keeps the component and shows it nowhere. */
  tags?: string[];
}

/** A component's picture, as scripts/thumbs.mjs took it: its file, its story, its size on screen. */
interface Thumb {
  id: string;
  file: string;
  width: number;
  height: number;
  /** Its top only: the rest goes on under the card's foot. */
  cut?: boolean;
}

type Thumbs = Partial<Record<ThemeChoice, Record<string, Thumb>>>;

interface Component {
  title: string;
  name: string;
  stories: Entry[];
}

/** The components of the index by area, in the sidebar's order: its stories only, without the gallery itself. */
export function areasOf(entries: Entry[]): { area: string; components: Component[] }[] {
  const areas = new Map<string, Map<string, Component>>();
  for (const entry of entries) {
    if (entry.type !== "story" || !entry.title.includes("/")) continue;
    const [area, ...rest] = entry.title.split("/");
    const components = areas.get(area) ?? new Map<string, Component>();
    areas.set(area, components);
    const component = components.get(entry.title) ?? { title: entry.title, name: rest.join(" / "), stories: [] };
    components.set(entry.title, component);
    component.stories.push(entry);
  }
  return [...areas].map(([area, components]) => ({ area, components: [...components.values()] }));
}

const anchor = (area: string) => `area-${area.toLowerCase().replace(/\W+/g, "-")}`;

/** Opens a story in the manager around this page, in place; a middle click follows the link instead. */
function open(event: React.MouseEvent, storyId: string) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  addons.getChannel().emit(SELECT_STORY, { storyId });
}

function Card({ component, thumb }: { component: Component; thumb?: Thumb }) {
  const story = thumb && component.stories.some((s) => s.id === thumb.id) ? thumb.id : component.stories[0].id;
  return (
    <a
      href={`./?path=/story/${story}`}
      target="_top"
      onClick={(event) => open(event, story)}
      className="group flex min-w-0 flex-col overflow-hidden rounded-lg border border-dp-line bg-dp-surface no-underline outline-none transition-colors duration-(--dp-dur-fast) hover:border-dp-line-strong focus-visible:border-dp-line-strong focus-visible:ring-2 focus-visible:ring-dp-line-strong"
    >
      <span className={cn("flex h-48 justify-center overflow-hidden bg-dp-canvas px-3", thumb?.cut ? "items-end pt-3" : "items-center py-3")}>
        {thumb ? (
          <img src={`./thumbs/${thumb.file}`} alt="" loading="lazy" decoding="async" style={{ width: thumb.width, aspectRatio: `${thumb.width} / ${thumb.height}` }} className="block max-h-full max-w-full object-contain object-bottom" />
        ) : (
          <span className="text-xs text-dp-text-3">No picture yet</span>
        )}
      </span>
      <span className="flex items-baseline gap-2 border-t border-dp-line px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-(length:--text-ui) font-medium text-dp-text">{component.name}</span>
        {component.stories.every((s) => s.tags?.includes("off-screen")) && <span className="shrink-0 text-xs text-dp-text-2">Not on screen</span>}
        <span className="shrink-0 font-mono text-xs text-dp-text-3">{component.stories.length}</span>
      </span>
    </a>
  );
}

/**
 * The page Storybook opens on: every component as a picture, by area. A card opens its story; its figure counts the
 * component's stories. The list is Storybook's own index, so a new story shows up by itself; the pictures are taken by
 * `pnpm storybook:thumbs` (git-ignored), in each theme, and a component without one still has its card.
 */
export function Gallery() {
  const palette = usePalette();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [thumbs, setThumbs] = useState<Thumbs>({});
  const [query, setQuery] = useState("");

  useEffect(() => {
    void fetch("./index.json").then(async (r) => setEntries(Object.values(((await r.json()) as { entries: Record<string, Entry> }).entries)), () => setEntries([]));
    // No pictures taken yet: the dev server answers with a page, not with JSON.
    void fetch("./thumbs/thumbs.json").then(async (r) => r.ok && setThumbs((await r.json()) as Thumbs)).catch(() => undefined);
  }, []);

  const areas = useMemo(() => areasOf(entries ?? []), [entries]);
  const words = query.trim().toLowerCase();
  const shown = words ? areas.map((a) => ({ ...a, components: a.components.filter((c) => c.title.toLowerCase().includes(words)) })).filter((a) => a.components.length > 0) : areas;
  const total = areas.reduce((sum, a) => sum + a.components.length, 0);
  const pictures = thumbs[palette] ?? {};

  return (
    <main className="mx-auto flex max-w-[1500px] flex-col gap-8 px-8 pt-8 pb-16">
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="m-0 text-2xl font-semibold text-dp-text">Components</h1>
            <p className="m-0 mt-1 text-(length:--text-ui) leading-5 text-dp-text-2">
              <span className="font-mono">{entries ? total : "…"}</span> components in <span className="font-mono">{entries ? areas.length : "…"}</span> areas. Pick one to see its states
            </p>
          </div>
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a component" aria-label="Find a component" className="w-72" />
        </div>
        <nav aria-label="Areas" className="flex flex-wrap gap-1.5">
          {shown.map(({ area, components }) => (
            <button
              key={area}
              type="button"
              onClick={() => document.getElementById(anchor(area))?.scrollIntoView({ block: "start" })}
              className="flex h-7 cursor-pointer items-center gap-1.5 rounded-sm border border-dp-line bg-transparent px-2 text-xs text-dp-text-2 outline-none hover:bg-dp-hover hover:text-dp-text focus-visible:border-dp-line-strong"
            >
              {area} <span className="font-mono text-dp-text-3">{components.length}</span>
            </button>
          ))}
        </nav>
      </header>
      {entries && shown.length === 0 && <p className="m-0 text-(length:--text-ui) text-dp-text-2">No component is called “{query.trim()}”</p>}
      {shown.map(({ area, components }) => (
        <section key={area} id={anchor(area)} aria-labelledby={`${anchor(area)}-name`} className="scroll-mt-6">
          <h2 id={`${anchor(area)}-name`} className="m-0 mb-3 text-base font-semibold text-dp-text">
            {area}
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
            {components.map((component) => (
              <Card key={component.title} component={component} thumb={pictures[component.title]} />
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
