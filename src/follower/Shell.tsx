import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { BrainCircuit, Check, ChevronDown, Code, FileDiff, MessageSquare, Settings, Shapes, Users, type LucideIcon } from "lucide-react";
import { useStore } from "zustand";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Hint } from "@/shell/buttons";
import { FLOAT_INSET, TITLE_BAR_BOTTOM, TITLE_BAR_HEIGHT, TITLE_BAR_TOP } from "@/shell/layout";
import { Logo } from "@/shell/Logo";
import { ZoomControl } from "@/shell/ZoomControl";
import { AgentsList, useAgents } from "./AgentsList";
import { Chats } from "./Chats";
import { Crash } from "./Crash";
import { canvasTopic, type Place } from "./doc";
import { EditNotice, EditSwitch } from "./EditBar";
import { followerMessages } from "./messages";
import { mirrorStore } from "./mirror";
import { LaunchLine, StartAgent } from "./StartAgent";
import { canvasesIn, go, heldTo, PAGES, useRoute, type PageName } from "./route";
import { useFits } from "./size";
import { AwayBand, useStateScreen } from "./states";

const FollowerCanvas = lazy(() => import("./FollowerCanvas").then((m) => ({ default: m.FollowerCanvas })));
const CodeView = lazy(() => import("./CodeView").then((m) => ({ default: m.CodeView })));
const ChangesView = lazy(() => import("./ChangesView").then((m) => ({ default: m.ChangesView })));
const TerminalView = lazy(() => import("./terminal/TerminalView").then((m) => ({ default: m.TerminalView })));
const MemoryView = lazy(() => import("./MemoryView").then((m) => ({ default: m.MemoryView })));
const SettingsView = lazy(() => import("./SettingsView").then((m) => ({ default: m.SettingsView })));

const ICONS: Record<PageName, LucideIcon> = { code: Code, changes: FileDiff, memory: BrainCircuit, chats: MessageSquare, settings: Settings };

const Note = ({ title, next }: { title: string; next?: string }) => (
  <div className="absolute inset-0 grid place-items-center p-6 text-center">
    <div role="status">
      <p className="text-(length:--text-ui) font-medium text-dp-text">{title}</p>
      {next && <p className="mt-1 text-(length:--text-ui) text-dp-text-2">{next}</p>}
    </div>
  </div>
);

/** The whole app in a browser, to look at: a bar, and under it the canvas or the page over it. */
export function Shell() {
  const t = followerMessages;
  const places = useStore(mirrorStore, (s) => s.places);
  const route = useRoute((one) => one);
  const fits = useFits();
  const screen = useStateScreen(places !== null);
  const place = places?.find((one) => one.id === route.projectId);
  // On a screen too small for the canvas, the chats stand over all of it; what was open is under them, as it was.
  const chats = route.page === "chats" || !fits;
  const terminal = fits && route.page === null ? route.terminalId : undefined;
  const covered = route.page !== null || chats || terminal !== undefined;
  useEffect(() => {
    document.title = place ? `${place.name} · dummyPlane` : "dummyPlane";
  }, [place]);
  useEffect(() => (route.page === null ? keepSelection() : undefined), [route.page]);
  if (screen) return screen;
  if (!place) return <main className="dp-ambient relative h-dvh w-screen"><Note title={t.noProject} next={t.noProjectNext} /></main>;
  return (
    // Docked over every view that covers the canvas, as the window is: the bar stands flush and the view fills the rest
    // (src/index.css, data-docked). The bar floats over the canvas alone.
    <div data-docked={chats ? "chat" : covered ? "" : undefined} className="dp-ambient relative h-dvh w-screen overflow-hidden text-dp-text">
      <main className="absolute inset-0" inert={chats}>
        {/* Laid out but not drawn under what covers it, as the window's is: coming back rebuilds nothing. */}
        <div inert={covered} className={cn("absolute inset-0 isolate", covered && "[content-visibility:hidden]")}>
          <CanvasPlace canvasId={route.canvasId} />
        </div>
        {terminal !== undefined && (
          <ErrorBoundary key={terminal} scope="terminal" fallback={(error, retry) => <div className="absolute inset-0 px-6 pt-20"><Crash error={error} retry={retry} /></div>}>
            <Suspense fallback={<Note title={t.loading} />}>
              <TerminalView nodeId={terminal} />
            </Suspense>
          </ErrorBoundary>
        )}
        {route.page !== null && route.page !== "chats" && (
          <ErrorBoundary key={`${place.id}:${route.page}`} scope={route.page} fallback={(error, retry) => <div className="absolute inset-0 px-6 pt-20"><Crash error={error} retry={retry} /></div>}>
            <Suspense fallback={<Note title={t.loading} />}>
              {route.page === "code" && <CodeView key={place.id} projectId={place.id} />}
              {route.page === "changes" && <Changes key={place.id} place={place} />}
              {route.page === "memory" && <MemoryView key={place.id} projectId={place.id} />}
              {route.page === "settings" && <SettingsView />}
            </Suspense>
          </ErrorBoundary>
        )}
      </main>
      <Chats shown={chats} fits={fits} />
      {fits && <Bar places={places!} place={place} />}
      {fits && !covered && route.canvasId && (
        <div className="absolute right-3 bottom-3 z-10 flex items-center gap-2">
          <EditSwitch />
          <ZoomControl />
        </div>
      )}
      {/* Over the bar the canvas is edited with; it speaks of a board and a note too. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-16 z-40 flex justify-center max-[1180px]:bottom-26">
        <EditNotice />
      </div>
      <AwayBand />
    </div>
  );
}

/** The project's changes, which say how many agents work where a switch would change the files. */
function Changes({ place }: { place: Place }) {
  return <ChangesView projectId={place.id} folder={place.path} atWork={useAgents(place).filter((one) => one.works).length} />;
}

/** On the canvas, Ctrl+A would mark every word of every card, as it does on a page. */
function keepSelection() {
  const listener = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() === "a" && (event.ctrlKey || event.metaKey) && !(event.target as Element).closest?.("input, textarea")) event.preventDefault();
  };
  window.addEventListener("keydown", listener);
  return () => window.removeEventListener("keydown", listener);
}

/** The canvas, kept drawn under a page over it. */
function CanvasPlace({ canvasId }: { canvasId: string | null }) {
  const t = followerMessages;
  const copy = useStore(mirrorStore, (s) => (canvasId ? s.canvases[canvasId] : undefined));
  const gone = useStore(mirrorStore, (s) => canvasId !== null && s.gone.includes(canvasTopic(canvasId)));
  // The nodes come with it: a card without its record would say that it is missing.
  const ready = useStore(mirrorStore, (s) => s.nodesOf.length > 0);
  if (!canvasId) return <Note title={t.noCanvas} />;
  if (gone) return <Note title={t.canvas.gone} />;
  if (!copy || !ready) return <Note title={t.loading} />;
  return (
    <ErrorBoundary key={canvasId} scope="canvas" fallback={(error, retry) => <div className="absolute inset-0 px-6 pt-20"><Crash error={error} retry={retry} /></div>}>
      <Suspense fallback={<Note title={t.loading} />}>
        <FollowerCanvas key={canvasId} canvasId={canvasId} copy={copy} />
      </Suspense>
    </ErrorBoundary>
  );
}

function Bar({ places, place }: { places: readonly Place[]; place: Place }) {
  const t = followerMessages;
  const page = useRoute((route) => route.page);
  const agents = useAgents(place);
  return (
    // The window's strip and bar: index.css places both, floating or docked, from these.
    <header data-title-strip className="pointer-events-none absolute inset-x-0 top-0 z-30" style={{ "--dp-strip-h": `${TITLE_BAR_BOTTOM}px`, "--dp-strip-top": `${TITLE_BAR_TOP}px`, "--dp-strip-inset": `${FLOAT_INSET}px`, "--dp-bar-h": `${TITLE_BAR_HEIGHT}px` } as CSSProperties}>
      <div data-title-bar className="dp-glass-strong pointer-events-auto flex w-full items-center gap-2 pr-2 pl-3.5">
        <Logo />
        <ProjectMenu places={places} place={place} />
        <span aria-hidden className="h-4.5 w-px shrink-0 bg-dp-line" />
        <Tabs place={place} agents={agents} />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <StartAgent place={place} />
          <nav aria-label={t.views} className="flex items-center gap-0.5">
            {PAGES.map((name) => {
              const Icon = ICONS[name];
              const on = page === name;
              return (
                <Hint key={name} label={t.pages[name]} side="bottom">
                  <Button variant="ghost" size="sm" aria-current={on ? "page" : undefined} onClick={() => go({ page: on ? null : name })} className={cn("h-7.5 gap-1.5 rounded-full px-2.5 text-(length:--text-ui) font-normal text-dp-text-2", on && "bg-dp-pill-on text-dp-text")}>
                    <Icon aria-hidden />
                    <span className="max-[1279px]:sr-only">{t.pages[name]}</span>
                  </Button>
                </Hint>
              );
            })}
          </nav>
          <AgentsButton place={place} agents={agents} />
        </div>
      </div>
      <LaunchLine />
    </header>
  );
}

function ProjectMenu({ places, place }: { places: readonly Place[]; place: Place }) {
  const t = followerMessages;
  const page = useRoute((route) => route.page);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`${t.project}: ${place.name}`} className="max-w-52 min-w-0 shrink-0 gap-1 rounded-full px-2 text-(length:--text-ui) font-medium">
          <span className="truncate">{place.name}</span>
          <ChevronDown aria-hidden className="size-3.5 text-dp-text-2" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={12} className="max-h-[70vh] w-72">
        {places.map((one) => (
          <DropdownMenuItem key={one.id} disabled={one.missing} aria-current={one.id === place.id ? "true" : undefined} onSelect={() => go(heldTo(places, { projectId: one.id, canvasId: null, page: page === "chats" ? null : page, threadId: null }))}>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{one.name}</span>
              <span className="block truncate font-mono text-xs text-dp-text-2">{one.missing ? t.missing : one.path}</span>
            </span>
            {one.id === place.id && <Check aria-hidden className="text-dp-accent-ink" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The project's canvases, in the window's order. The row scrolls sideways; the one looked at is kept in view. */
function Tabs({ place, agents }: { place: Place; agents: ReturnType<typeof useAgents> }) {
  const t = followerMessages;
  const { canvasId, page } = useRoute((route) => route);
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    row.current?.querySelector('[aria-current="page"], [data-under]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [canvasId, place.id]);
  return (
    <nav
      ref={row}
      aria-label={t.tabs}
      onWheel={(event) => {
        if (row.current && event.deltaX === 0) row.current.scrollLeft += event.deltaY;
      }}
      className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
    >
      {canvasesIn(place).map((tab) => {
        const here = tab.id === canvasId;
        const working = agents.filter((one) => one.canvasId === tab.id && one.works).length;
        return (
          <Button
            key={tab.id}
            variant="ghost"
            size="sm"
            aria-current={here && page === null ? "page" : undefined}
            data-under={here && page !== null ? "" : undefined}
            aria-label={t.tabName(tab.name, working)}
            onClick={() => go({ canvasId: tab.id, page: null })}
            className={cn("h-7.5 shrink-0 gap-2 rounded-full border border-transparent px-3 text-(length:--text-ui) font-normal text-dp-text-2", here && (page === null ? "border-dp-line bg-dp-pill-on text-dp-text" : "border-dp-line text-dp-text"))}
          >
            <Shapes aria-hidden className="size-3.5" />
            <span className="max-w-40 truncate">{tab.name}</span>
            {working > 0 && <span className="font-mono text-xs text-dp-text-2 tabular-nums">{working}</span>}
          </Button>
        );
      })}
    </nav>
  );
}

function AgentsButton({ place, agents }: { place: Place; agents: ReturnType<typeof useAgents> }) {
  const t = followerMessages;
  const [open, setOpen] = useState(false);
  const asking = agents.filter((one) => one.asks).length;
  const working = agents.filter((one) => one.works).length;
  const words = asking > 0 ? t.asking(asking) : working > 0 ? t.working(working) : t.agentsCount(agents.length);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`${t.agents}: ${words}`} className={cn("h-7.5 gap-1.5 rounded-full px-2.5 text-(length:--text-ui) font-normal text-dp-text-2", asking > 0 && "text-dp-wait")}>
          <Users aria-hidden />
          <span className="tabular-nums">{words}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={12} aria-label={t.agents} className="max-h-[70vh] w-96 overflow-y-auto p-2">
        <AgentsList place={place} agents={agents} onPick={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
