// The engine's protocol as upstream's contracts package declares it, read from source text (never run), and the
// difference between two releases: RPC methods, dispatchCommand types, orchestration events, settings keys and
// auth scopes, each with a signature that changes when its schema or anything it uses changes.
//
// Upstream source is data here: it is split into top-level blocks and compared, nothing in it is evaluated.
import { createHash } from "node:crypto";

/** Splits a TypeScript file into its top-level declarations: name -> text. */
export function topLevelBlocks(source) {
  const blocks = new Map();
  const lines = source.split(/\r?\n/);
  const start = /^(?:export\s+)?(?:declare\s+)?(?:const|let|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;
  let name = null;
  let body = [];
  const flush = () => {
    if (name !== null) blocks.set(name, (blocks.has(name) ? `${blocks.get(name)}\n` : "") + body.join("\n"));
  };
  for (const line of lines) {
    const m = start.exec(line);
    if (m) {
      flush();
      name = m[1];
      body = [line];
    } else if (/^(?:import|export\s*\{|export\s*\*)/.test(line)) {
      flush();
      name = null;
      body = [];
    } else if (name !== null) body.push(line);
  }
  flush();
  return blocks;
}

/** A block without its comments and with its spaces collapsed: a change of comment or layout is no change. */
export function normalize(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}()[\],:;])\s*/g, "$1")
    .replace(/,([}\])])/g, "$1")
    .trim();
}

const IDENT = /\b[A-Za-z_$][\w$]*\b/g;

/** Every symbol of the package's top-level declarations, with its normalized text. */
export function symbolTable(files) {
  const table = new Map();
  for (const [file, source] of files) {
    for (const [name, text] of topLevelBlocks(source)) table.set(name, { file, text: normalize(text) });
  }
  return table;
}

/** The names a text uses, followed through the table, itself included. */
export function closure(table, text, seen = new Set()) {
  for (const word of new Set(text.match(IDENT) ?? [])) {
    if (seen.has(word) || !table.has(word)) continue;
    seen.add(word);
    closure(table, table.get(word).text, seen);
  }
  return seen;
}

const digest = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Containers that name every method or member: reaching them says nothing about one method. */
const CONTAINERS = ["WS_METHODS", "ORCHESTRATION_V2_WS_METHODS", "OrchestrationV2Command", "OrchestrationV2DomainEvent", "OrchestrationV2ShellStreamItemBase", "ClientSettingsSchema", "ServerSettings", "ProjectSettingsOverrides"];

/** The signature of a piece of text: its own words and every definition it reaches. */
function signature(table, text) {
  const names = [...closure(table, normalize(text), new Set(CONTAINERS))].filter((n) => !CONTAINERS.includes(n)).sort();
  return { sig: digest([normalize(text), ...names.map((n) => `${n}=${table.get(n).text}`)].join("\n")), uses: names, own: normalize(text) };
}

/** The value of each `key: "value"` of an object literal `export const NAME = { ... }`. */
function objectEntries(source, name) {
  const start = source.indexOf(`export const ${name} = {`);
  if (start === -1) return new Map();
  const body = source.slice(start, source.indexOf("\n}", start));
  return new Map([...body.matchAll(/^\s+(\w+):\s*"([^"]+)"/gm)].map((m) => [m[1], m[2]]));
}

/** The members of `export const NAME = Schema.Union([ ... ])`, each the text of one member at the union's depth. */
export function unionMembers(source, name) {
  const at = source.search(new RegExp(`(?:export\\s+)?const ${name} = Schema\\.Union\\(\\[`));
  if (at === -1) return [];
  let i = source.indexOf("[", at) + 1;
  const members = [];
  let depth = 0;
  let from = i;
  let quote = null;
  for (; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "/" && source[i + 1] === "/") i = source.indexOf("\n", i);
    else if (c === "/" && source[i + 1] === "*") i = source.indexOf("*/", i) + 1;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) break;
      depth--;
    } else if (c === "," && depth === 0) {
      members.push(source.slice(from, i));
      from = i + 1;
    }
  }
  const last = source.slice(from, i);
  if (last.trim()) members.push(last);
  return members.map((m) => m.trim()).filter(Boolean);
}

/** The literal type names of a union member: `type: Schema.Literal("x")` or `type: Schema.Literals([...])`. */
function memberTypes(member, table) {
  const one = /\btype:\s*Schema\.Literal\(\s*"([^"]+)"/.exec(member);
  if (one) return [one[1]];
  const many = /\btype:\s*Schema\.Literals\(\s*\[([^\]]*)\]/.exec(member);
  if (many) return [...many[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  // A member named by its schema: read the type from its definition.
  const ref = /^([A-Z][\w$]*)$/.exec(member.replace(/\s/g, ""));
  if (ref && table.has(ref[1])) return memberTypes(table.get(ref[1]).text, table);
  return [];
}

/** The top-level fields of `export const NAME = Schema.Struct({ ... })`: field -> its text. */
function structFields(source, name) {
  const at = source.search(new RegExp(`(?:export\\s+)?const ${name} = Schema\\.Struct\\(\\{`));
  if (at === -1) return new Map();
  const end = source.indexOf("\n});", at);
  const body = source.slice(source.indexOf("{", at) + 1, end === -1 ? undefined : end);
  const fields = new Map();
  let key = null;
  let text = [];
  for (const line of body.split(/\r?\n/)) {
    const m = /^ {2}(?:(\w+)\??:|\.\.\.([\w.]+),)/.exec(line);
    if (m) {
      if (key) fields.set(key, text.join("\n"));
      key = m[1] ?? `...${m[2]}`;
      text = [line];
    } else if (key) text.push(line);
  }
  if (key) fields.set(key, text.join("\n"));
  return fields;
}

const SETTINGS = [
  ["client", "settings.ts", "ClientSettingsSchema"],
  ["server", "settings.ts", "ServerSettings"],
  ["project", "settings.ts", "ProjectSettingsOverrides"],
];
const EVENT_UNIONS = [
  ["orchestrationV2.ts", "OrchestrationV2DomainEvent"],
  ["orchestrationV2.ts", "OrchestrationV2ShellStreamItemBase"],
];

/**
 * Reads the protocol of one release. `files`: Map of path under packages/contracts/src -> text (tests left out).
 */
export function readProtocol(files) {
  const table = symbolTable(files);
  const text = (f) => files.get(f) ?? "";
  const out = { rpc: {}, commands: {}, events: {}, settings: {}, scopes: {}, guardedScopes: {}, constants: {} };
  const sign = (bucket, key, body) => {
    out[bucket][key] = signature(table, body);
  };

  // RPC methods: WS_METHODS and ORCHESTRATION_V2_WS_METHODS, each signed by its Rpc.make block.
  const methodObjects = [
    ["WS_METHODS", objectEntries(text("rpc.ts"), "WS_METHODS")],
    ["ORCHESTRATION_V2_WS_METHODS", objectEntries(text("orchestrationV2.ts"), "ORCHESTRATION_V2_WS_METHODS")],
  ];
  const rpcBlocks = new Map();
  for (const [, source] of files) {
    for (const [, block] of topLevelBlocks(source)) {
      const m = /Rpc\.make\(\s*(WS_METHODS|ORCHESTRATION_V2_WS_METHODS)\.(\w+)/.exec(block);
      if (m) rpcBlocks.set(`${m[1]}.${m[2]}`, block);
    }
  }
  for (const [object, entries] of methodObjects) {
    for (const [key, method] of entries) sign("rpc", method, rpcBlocks.get(`${object}.${key}`) ?? `${object}.${key}`);
  }

  // dispatchCommand types: the members of OrchestrationV2Command.
  for (const member of unionMembers(text("orchestrationV2.ts"), "OrchestrationV2Command")) {
    for (const type of memberTypes(member, table)) sign("commands", type, member);
  }

  // Events: the domain events and the shell stream's items.
  for (const [file, union] of EVENT_UNIONS) {
    for (const member of unionMembers(text(file), union)) {
      for (const type of memberTypes(member, table)) sign("events", type, member);
    }
  }

  // Settings keys.
  for (const [scope, file, struct] of SETTINGS) {
    for (const [key, body] of structFields(text(file), struct)) sign("settings", `${scope}.${key}`, body);
  }

  // Auth scopes, and the scope a client needs for a guarded method.
  for (const m of text("auth.ts").matchAll(/^export const (Auth\w+Scope) = "([^"]+)"/gm)) out.scopes[m[2]] = { sig: m[1], uses: [], own: m[1] };
  for (const m of text("auth.ts").matchAll(/^const (Auth\w+Scope) = "([^"]+)"/gm)) out.scopes[m[2]] = { sig: m[1], uses: [], own: m[1] };
  const scopeOf = Object.fromEntries(Object.entries(out.scopes).map(([v, s]) => [s.sig, v]));
  const methodOf = new Map(methodObjects.flatMap(([object, entries]) => [...entries].map(([k, v]) => [`${object}.${k}`, v])));
  const guarded = text("clientRpcPermissions.ts");
  for (const m of guarded.matchAll(/\[(WS_METHODS|ORCHESTRATION_V2_WS_METHODS)\.(\w+)\]:\s*(Auth\w+Scope)/g)) {
    const method = methodOf.get(`${m[1]}.${m[2]}`);
    if (method) out.guardedScopes[method] = { sig: scopeOf[m[3]] ?? m[3], uses: [], own: scopeOf[m[3]] ?? m[3] };
  }

  // Versions the app checks.
  const num = (file, name) => {
    const m = new RegExp(`export const ${name} = (\\d+)`).exec(text(file));
    return m ? Number(m[1]) : null;
  };
  out.constants.orchestrationProtocolVersion = num("environment.ts", "ORCHESTRATION_PROTOCOL_VERSION");
  out.table = table;
  return out;
}

const BUCKETS = ["rpc", "commands", "events", "settings", "scopes", "guardedScopes"];

/** What changed between two protocols: per bucket, added, removed and changed (with the definitions that changed). */
export function diffProtocol(before, after) {
  const changedSymbols = new Set();
  for (const [name, { text }] of after.table) {
    if (!before.table.has(name) || before.table.get(name).text !== text) changedSymbols.add(name);
  }
  const diff = {};
  for (const bucket of BUCKETS) {
    const a = before[bucket];
    const b = after[bucket];
    const added = Object.keys(b).filter((k) => !(k in a)).sort();
    const removed = Object.keys(a).filter((k) => !(k in b)).sort();
    const changed = Object.keys(b)
      .filter((k) => k in a && a[k].sig !== b[k].sig)
      .sort()
      .map((k) => ({
        name: k,
        own: a[k].own !== b[k].own,
        from: bucket === "scopes" || bucket === "guardedScopes" ? a[k].own : undefined,
        to: bucket === "scopes" || bucket === "guardedScopes" ? b[k].own : undefined,
        via: b[k].uses.filter((u) => changedSymbols.has(u)),
      }));
    diff[bucket] = { added, removed, changed };
  }
  diff.constants = { before: before.constants, after: after.constants };
  return diff;
}

const READS = /^(get|list|read|search|subscribe|probe|check|resolve|browse|scan|describe|preview|status)/i;
const WRITES = /^(set|update|upsert|remove|delete|create|write|run|start|stop|install|sign|store|import|mutate|launch|dispatch|configure|connect|bind|share|reclaim|refresh|open|close|adjust|clear|report|reset|restart|apply|switch|fork|move|cancel)/i;
const RISKY = /runtimeMode|RuntimeMode|full-access|workspaceStrategy|worktreePath|modelSelection|ModelSelection|providerInstance|homePath/;

/**
 * A suggested class for a method or command the gate has not seen, with why. Only a suggestion: a person classes it
 * in t3/gate.json, and until then the proxy refuses it.
 */
export function suggestClass(kind, tag, gate, info, proxyScopes) {
  const table = kind === "rpc" ? gate.rpc : gate.commands;
  const ns = tag.split(".")[0];
  const kin = Object.entries(table).filter(([k]) => k.split(".")[0] === ns);
  const classes = [...new Set(kin.map(([, v]) => v))];
  const verb = tag.split(/[.-]/).pop();
  const scope = info.guardedScope;
  const touches = info.own && RISKY.test(info.own) ? info.own.match(RISKY)[0] : null;
  if (scope && proxyScopes && !proxyScopes.includes(scope)) {
    return { class: "refuse", why: `the client needs scope ${scope}, which the proxy's session (chat_client::SCOPES) does not hold` };
  }
  if (touches) {
    return { class: "gate", why: `its schema names ${touches}: gate::decide must check it (never full access, a dp-* kit, no engine-made worktree), which needs code in src-tauri/src/chat_client/gate.rs` };
  }
  if (classes.length === 1 && kin.length >= 2) {
    return { class: classes[0], why: `like the ${kin.length} other ${ns}.* ${kind === "rpc" ? "methods" : "commands"}, all ${classes[0]}` };
  }
  if (READS.test(verb) && (!classes.length || !classes.every((c) => c === "refuse"))) return { class: "pass", why: `reads (${verb}); ${ns}.* has ${classes.join("/") || "no entry yet"}` };
  if (WRITES.test(verb)) {
    return classes.includes("gate")
      ? { class: "gate", why: `writes (${verb}) where ${ns}.* has gated entries: needs a rule in gate.rs` }
      : { class: "refuse", why: `writes (${verb}) and ${ns}.* has ${classes.join("/") || "no entry"}: refuse until dummyPlane needs it` };
  }
  return { class: "refuse", why: `new and unknown (${ns}.* has ${classes.join("/") || "no entry"}): refuse until someone needs it` };
}
