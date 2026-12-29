import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FIELD_LABEL } from "@/components/ui/label";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { IconButton } from "@/shell/buttons";
import { agentPresetsMessages } from "./messages";
import { joinArgs, joinEnv, missingFor, missingText, splitArgs, splitEnv } from "./presetLists";
import { presetErrorText, savePreset } from "./save";
import type { AgentPreset, CarriedMcpServer, PresetMissing } from "./types";

/** Who is being edited: a server by its place in the list, or a new one. */
type Editing = { at: number } | { at: "new" } | null;

/**
 * The MCP servers a preset brings itself (`carriedMcpServers`): started for its terminals alone, from their own MCP
 * file, nothing installed. Each says what this PC lacks to run it (a command not on the PATH: what to install), and
 * is added, edited and removed here; a refusal (a blank name or command, dummyPlane's own name, a name twice) is said
 * under the form.
 */
export function CarriedServers({ projectId, preset, missing }: { projectId: string; preset: AgentPreset; missing: PresetMissing[] | null }) {
  const t = useMessages(agentPresetsMessages);
  const c = t.carried;
  const [editing, setEditing] = useState<Editing>(null);
  const servers = preset.carriedMcpServers;

  const save = async (next: (servers: readonly CarriedMcpServer[]) => CarriedMcpServer[]): Promise<string | null> => {
    const refused = await savePreset(projectId, preset.id, (latest) => ({ carriedMcpServers: next(latest.carriedMcpServers) }), ["blankServer", "reservedServerName", "serverTwice"]);
    return refused ? presetErrorText(refused) : null;
  };
  const remove = (at: number) => {
    setEditing(null);
    void save((list) => list.filter((_, i) => i !== at));
  };

  // None, and none being written: one quiet line in the MCP servers' part of the kit, its title, what it is, and the way
  // to add one, where a block of four lines stood under every preset's servers.
  if (servers.length === 0 && editing?.at !== "new") {
    return (
      <section data-carried-servers aria-labelledby={`${preset.id}-carried`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-dp-line pt-1.5">
        <h5 id={`${preset.id}-carried`} className="text-xs text-dp-text-2">
          {c.title}
        </h5>
        <p className="min-w-0 flex-1 text-xs text-dp-text-3">{c.hint}</p>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing({ at: "new" })} className="-mr-2 text-dp-text-2 hover:text-dp-text">
          <Plus data-icon="inline-start" />
          {c.add}
        </Button>
      </section>
    );
  }
  return (
    <section data-carried-servers aria-labelledby={`${preset.id}-carried`} className="flex flex-col gap-2 border-t border-dp-line pt-3">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <h5 id={`${preset.id}-carried`} className="dp-label">
            {c.title}
          </h5>
          <p className="text-(length:--text-ui) leading-5 text-dp-text-2">{c.hint}</p>
        </div>
        {editing?.at !== "new" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing({ at: "new" })}>
            <Plus data-icon="inline-start" />
            {c.add}
          </Button>
        )}
      </div>
      <ul className="flex flex-col">
        {servers.map((server, at) =>
          editing?.at === at ? (
            <li key={`edit:${server.name}`} className="py-1">
              <ServerForm server={server} onCancel={() => setEditing(null)} onSave={(next) => save((list) => list.map((s, i) => (i === at ? next : s)))} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <ServerRow
              key={server.name}
              server={server}
              missing={missing === null ? undefined : (missingFor(missing, "mcpServer", server.name) ?? null)}
              onEdit={() => setEditing({ at })}
              onRemove={() => remove(at)}
            />
          ),
        )}
        {editing?.at === "new" && (
          <li className="py-1">
            <ServerForm onCancel={() => setEditing(null)} onSave={(next) => save((list) => [...list, next])} onDone={() => setEditing(null)} />
          </li>
        )}
      </ul>
    </section>
  );
}

/**
 * One server: its name, its command line in the code font (cut, whole on hover), and what it lacks here, or Ready.
 * `missing`: undefined while the launch's reckoning is not known, null when it lacks nothing.
 */
function ServerRow(props: { server: CarriedMcpServer; missing: PresetMissing | null | undefined; onEdit: () => void; onRemove: () => void }) {
  const { server, missing } = props;
  const t = useMessages(agentPresetsMessages);
  const line = [server.command, joinArgs(server.args)].filter(Boolean).join(" ");
  return (
    <li data-carried-server={server.name} className="group/row -mx-2 flex min-h-10 items-center gap-3 rounded-md px-2 py-1 hover:bg-dp-hover">
      <div className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-(length:--text-ui) leading-5 text-dp-text">{server.name}</span>
          <span title={line} className="min-w-0 flex-1 truncate font-mono text-xs text-dp-text-3">
            {line}
          </span>
        </span>
        {missing ? (
          <span data-server-missing className="flex items-start gap-1 text-(length:--text-ui) text-dp-text-2">
            <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0 text-dp-wait" />
            <span>{missingText(missing, t.missing)}</span>
          </span>
        ) : (
          missing === null && <span className="block text-xs text-dp-text-3">{t.carried.ready}</span>
        )}
      </div>
      <IconButton label={t.carried.edit(server.name)} onClick={props.onEdit}>
        <Pencil />
      </IconButton>
      <IconButton label={t.carried.remove(server.name)} onClick={props.onRemove} className="hover:bg-dp-danger/10 hover:text-dp-danger focus-visible:ring-dp-danger">
        <Trash2 />
      </IconButton>
    </li>
  );
}

/** A server's fields: name, command, arguments on one line, environment one `KEY=value` a line. */
function ServerForm(props: { server?: CarriedMcpServer; onSave: (server: CarriedMcpServer) => Promise<string | null>; onCancel: () => void; onDone: () => void }) {
  const c = useMessages(agentPresetsMessages).carried;
  const [name, setName] = useState(props.server?.name ?? "");
  const [command, setCommand] = useState(props.server?.command ?? "");
  const [args, setArgs] = useState(joinArgs(props.server?.args ?? []));
  const [env, setEnv] = useState(joinEnv(props.server?.env ?? {}));
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const form = useRef<HTMLFormElement>(null);
  // Opened low in the tab, its Save may stand under the fold: the tab brings the whole form into view, at once.
  useEffect(() => { form.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const submit = async () => {
    const refused = await props.onSave({ name: name.trim(), command: command.trim(), args: splitArgs(args), env: splitEnv(env) });
    setError(refused);
    if (!refused) props.onDone();
  };
  return (
    <form
      ref={form}
      data-server-form
      className="flex flex-col gap-2 rounded-lg border border-dp-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onKeyDown={(e) => {
        // Escape gives the form up, here and nowhere else: the Settings page stays.
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onCancel();
        }
      }}
    >
      <Field label={c.name}>
        {(id) => <Input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-invalid={error !== null} aria-describedby={error ? errorId : undefined} spellCheck={false} className="h-8" />}
      </Field>
      <Field label={c.command}>{(id) => <Input id={id} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" spellCheck={false} className="h-8 font-mono text-xs md:text-xs" />}</Field>
      <Field label={c.args} hint={c.argsHint}>
        {(id, hint) => (
          <Input id={id} value={args} onChange={(e) => setArgs(e.target.value)} aria-describedby={hint} placeholder="@playwright/mcp@latest --headless" spellCheck={false} className="h-8 font-mono text-xs md:text-xs" />
        )}
      </Field>
      <Field label={c.env} hint={c.envHint}>
        {(id, hint) => <Textarea id={id} value={env} onChange={(e) => setEnv(e.target.value)} aria-describedby={hint} spellCheck={false} className="min-h-12 font-mono text-xs md:text-xs" />}
      </Field>
      {error && (
        <p id={errorId} role="alert" className="text-(length:--text-ui) leading-5 text-dp-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="sm" onClick={props.onCancel} className="text-dp-text-2 hover:text-dp-text">
          {c.cancel}
        </Button>
        <Button type="submit" size="sm">
          {c.save}
        </Button>
      </div>
    </form>
  );
}

/** A field of the form: its label over it, a quiet line under the label when there is something to know. */
function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId: string | undefined) => ReactNode }) {
  const id = useId();
  const hintId = useId();
  return (
    <div className={cn("grid grid-cols-[7rem_minmax(0,1fr)] items-start gap-x-3")}>
      <label htmlFor={id} className={cn(FIELD_LABEL, "leading-8")}>
        {label}
      </label>
      <div className="flex min-w-0 flex-col gap-1">
        {children(id, hint ? hintId : undefined)}
        {hint && (
          <span id={hintId} className="text-xs text-dp-text-3">
            {hint}
          </span>
        )}
      </div>
    </div>
  );
}
