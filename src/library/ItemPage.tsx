import { useState, type ReactNode } from "react";
import { Check, CircleQuestionMark, Info, Network, Plug, ScrollText, SlidersHorizontal, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { AGENTS } from "@/agents/catalog";
import { confirmAction } from "@/components/confirm";
import { Tag } from "@/components/Tag";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { cn } from "@/lib/utils";
import { CARD, COLUMN, Fact, Facts, Head, PAGE, Part } from "@/plugins/parts";
import { showPlugin } from "@/plugins/pluginsStore";
import { SETTING_HINT } from "@/settings/parts";
import { KIT_DETAIL } from "@/libraryPage/kitParts";
import { showSkill } from "@/skills/skillsIntentStore";
import { AddToMine, canAdd } from "./AddDialog";
import { libraryMessages } from "./messages";
import { otherVersion } from "./own";
import { isPending, ItemApproval } from "./setup/ItemApproval";
import { useLibrary } from "./store";
import type { LibraryItem, Part as LibraryPart } from "./types";
import { hereOf, missingLines, partGroups } from "./view";

/*
 * One item of the Library: what is wrong with it, what it would run or read, what it names, what each PC needs, then
 * what it holds, to read only. Every word of it is other people's: plain text, never handed to anything that runs.
 */

export function ItemPage({ projectId, item, items, configDir, onChoose, onStale }: { projectId: string; item: LibraryItem; items: readonly LibraryItem[]; configDir: string | null; onChoose: (id: string) => void; onStale: () => void }) {
  const t = useMessages(libraryMessages);
  const missing = missingLines(item);
  const groups = partGroups(item.parts);
  return (
    <section aria-label={item.name} data-library-item={item.id} className={KIT_DETAIL}>
      <div className={PAGE}>
        <div className={cn(COLUMN, "gap-4")}>
          <Head icon={KIND_ICONS[item.kind]} title={item.name} aside={<Tag>{t.kind[item.kind]}</Tag>} line={item.description.trim() || undefined}>
            {canAdd(item) && <AddToMine key={item.id} projectId={projectId} item={item} configDir={configDir} onStale={onStale} />}
            {item.kind === "plugin" && item.content && (
              <Button type="button" variant="outline" size="sm" data-open-plugins onClick={() => showPlugin(item.content!.plugin, item.name)}>
                {t.openPlugins}
              </Button>
            )}
          </Head>
          <div className="-mt-2 flex flex-col gap-1">
            {item.kind !== "skill" && !item.held && <p className={SETTING_HINT}>{item.kind === "plugin" || canAdd(item) ? t.useIt[item.kind] : t.useAfter}</p>}
            <p className="font-mono text-xs break-all text-dp-text-2">{item.path}</p>
          </div>
          {item.held && <Said kind="held" icon={TriangleAlert} title={t.standing.held} lines={[t.held(item.held)]} />}
          {isPending(item) && <Said kind="approval" icon={TriangleAlert} title={t.approval[item.approval!]} />}
          {missing.length > 0 && <Said kind="missing" icon={TriangleAlert} title={t.missingTitle} lines={missing} />}
          {item.kind === "plugin" && otherVersion(item) && <Said kind="version" icon={Info} title={t.otherVersion(item.installed!, item.content!.release)} />}
          {groups.length > 0 && (
            <Part label={t.whatRuns}>
              <div className={CARD}>
                {groups.map((group) => (
                  <div key={group.what} data-parts={group.what} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0 @2xl/detail:flex-row @2xl/detail:gap-4">
                    <p className="w-36 shrink-0 text-(length:--text-ui) leading-5 text-dp-text">{t.parts[group.what]}</p>
                    <ul className="flex min-w-0 flex-1 flex-col gap-1.5">
                      {group.parts.map((part) => (
                        <PartLine key={`${part.name}:${part.path}`} part={part} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Part>
          )}
          {item.with.length > 0 && (
            <Part label={t.whatNames}>
              <ul className="flex flex-wrap gap-2">
                {item.with.map((named) => {
                  const there = items.find((one) => one.kind === named.kind && one.key === named.key);
                  return (
                    <li key={`${named.kind}:${named.key}`}>
                      {there ? (
                        <Button type="button" variant="outline" size="sm" data-named={there.id} onClick={() => onChoose(there.id)} className="font-normal">
                          {named.name}
                          <span className="text-xs text-dp-text-2">{t.kind[named.kind]}</span>
                        </Button>
                      ) : (
                        // Not shared: there is nothing to go to.
                        <span data-named-missing className="flex h-7 items-center gap-2 text-(length:--text-ui) text-dp-text-2">
                          {named.name}
                          <span className="text-xs">{t.kind[named.kind]}</span>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Part>
          )}
          {item.needs.length > 0 && (
            <Part label={t.eachNeeds}>
              <ul className={CARD}>
                {item.needs.map((need) => {
                  const here = hereOf(need.here);
                  const { icon: Mark, ink } = HERE[here];
                  return (
                    <li key={`${need.kind}:${need.name}`} data-need={here} className="flex min-h-9 items-center gap-2 py-1.5 text-(length:--text-ui)">
                      <Mark aria-hidden className={cn("size-4 shrink-0", ink)} />
                      <span className="shrink-0 text-dp-text-2">{t.needKinds[need.kind]}</span>
                      <span className="min-w-0 flex-1 break-all text-dp-text">{need.name}</span>
                      <span className="shrink-0 text-xs text-dp-text-2">{t.here[here]}</span>
                    </li>
                  );
                })}
              </ul>
            </Part>
          )}
          {/* A skill that waits shows its text once, where it is approved. */}
          {!(item.kind === "skill" && isPending(item)) && <Content item={item} />}
          <ItemApproval projectId={projectId} item={item} />
          <Out projectId={projectId} item={item} />
        </div>
      </div>
    </section>
  );
}

/** Each kind's mark, the one its own list has. */
const KIND_ICONS: Record<LibraryItem["kind"], LucideIcon> = { preset: SlidersHorizontal, fleet: Network, skill: ScrollText, plugin: Plug };

/** A shape for each answer, beside its word: never the colour alone. */
const HERE: Record<ReturnType<typeof hereOf>, { icon: LucideIcon; ink: string }> = {
  here: { icon: Check, ink: "text-dp-ok" },
  missing: { icon: X, ink: "text-dp-wait" },
  unknown: { icon: CircleQuestionMark, ink: "text-dp-text-2" },
};

/** What there is to say of an item before anything else: why it is held, what it lacks, another version. */
function Said({ kind, icon: Icon, title, lines = [] }: { kind: "held" | "approval" | "missing" | "version"; icon: LucideIcon; title: string; lines?: string[] }) {
  return (
    <div data-said={kind} className="flex gap-2 rounded-lg border border-dp-line px-3 py-2.5">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", kind === "version" ? "text-dp-text-2" : "text-dp-wait")} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-(length:--text-ui) font-medium text-dp-text">{title}</p>
        {lines.map((line) => (
          <p key={line} className={cn(SETTING_HINT, "break-words")}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

function PartLine({ part }: { part: LibraryPart }) {
  const t = useMessages(libraryMessages);
  return (
    <li className="min-w-0">
      <span className="block text-(length:--text-ui) leading-5 break-all text-dp-text">{part.name}</span>
      {part.path && <span className="block font-mono text-xs break-all text-dp-text-2">{part.path}</span>}
      {part.files.length > 0 && (
        <details className="text-xs text-dp-text-2">
          <summary className="w-fit cursor-pointer rounded-sm outline-none hover:text-dp-text focus-visible:ring-2 focus-visible:ring-dp-accent/70">{t.files(part.files.length)}</summary>
          <ul className="mt-1 flex flex-col gap-0.5 pl-3 font-mono break-all">
            {part.files.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

/** What it holds, to read only: a preset's instructions and model, a fleet type's roles, a skill's text, a plugin's source. */
function Content({ item }: { item: LibraryItem }) {
  const t = useMessages(libraryMessages);
  // A held item has already said why it cannot be read.
  if (item.content === null) return item.held ? null : <p className={SETTING_HINT}>{t.itemFile}</p>;
  if (item.kind === "skill")
    return (
      <Part label={t.skillText}>
        <Written mono>{item.content}</Written>
      </Part>
    );
  if (item.kind === "preset")
    return (
      <>
        <Facts alone>
          <Fact label={t.agent}>{AGENTS[item.content.agent]?.label ?? item.content.agent}</Fact>
          <Fact label={t.model}>{item.content.model ?? t.ownChoice}</Fact>
        </Facts>
        <Part label={t.instructions}>{item.content.instructions.trim() ? <Written>{item.content.instructions}</Written> : <p className={SETTING_HINT}>{t.noInstructions}</p>}</Part>
      </>
    );
  if (item.kind === "fleet")
    return (
      <Part label={t.roles}>
        {item.content.roles.length === 0 ? (
          <p className={SETTING_HINT}>{t.noRoles}</p>
        ) : (
          <ul className={CARD}>
            {item.content.roles.map((role) => (
              <li key={role.name} data-role={role.name} className="flex flex-col gap-0.5 py-2 first:pt-0 last:pb-0">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-(length:--text-ui) text-dp-text">
                  {role.name}
                  {role.presetId && <span className="text-xs text-dp-text-2">{t.rolePreset(role.presetId.split(":").pop()!)}</span>}
                </span>
                {role.description && <span className={cn(SETTING_HINT, "break-words")}>{role.description}</span>}
              </li>
            ))}
          </ul>
        )}
      </Part>
    );
  return (
    <Facts alone>
      <Fact label={t.pluginId}>{item.content.plugin}</Fact>
      <Fact label={t.marketplace}>{item.content.marketplace}</Fact>
      <Fact label={t.version}>{item.content.release}</Fact>
    </Facts>
  );
}

/** Other people's words, as they wrote them: plain text in a frame, never Markdown. It scrolls, so it takes the keyboard. */
function Written({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return (
    <pre
      tabIndex={0}
      className={cn(
        "max-h-80 overflow-auto rounded-lg border border-dp-line px-3 py-2 break-words whitespace-pre-wrap text-dp-text outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70",
        mono ? "font-mono text-xs" : "font-sans text-(length:--text-ui) leading-5",
      )}
    >
      {children}
    </pre>
  );
}

/** At the end, quiet: the way out of the Library. A skill's is its folder, which Library › Skills keeps. */
function Out({ projectId, item }: { projectId: string; item: LibraryItem }) {
  const t = useMessages(libraryMessages);
  const unshare = useLibrary((s) => s.unshare);
  const [busy, setBusy] = useState(false);
  if (item.kind === "skill")
    return (
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={SETTING_HINT}>{t.skillFolder}</span>
        <Button type="button" variant="outline" size="sm" data-open-skills onClick={() => {
          showSkill(projectId, "dummyplane", item.key);
        }}>
          {t.openSkills}
        </Button>
      </p>
    );
  const takeOut = async () => {
    const yes = await confirmAction({ title: t.takeOutTitle(item.name), description: t.takeOutHint(item.path), confirm: t.takeOut, cancel: t.cancel, destructive: true });
    if (!yes) return;
    setBusy(true);
    try {
      if (!(await unshare(projectId, item))) toastError(t.unshareChanged);
    } catch (error) {
      toastError(t.takeOutFailed, { error });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-take-out
        disabled={busy || item.fileDigest === null}
        onClick={() => void takeOut()}
        className="-ml-2.5 text-dp-text-2 hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger"
      >
        {t.unshare}
      </Button>
    </div>
  );
}
