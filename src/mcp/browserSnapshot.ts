/*
 * browser_snapshot's text: Chrome's accessibility tree (Accessibility.getFullAXTree) as a compact outline, one line per
 * element the page shows, each with a ref ("e12") the agent gives browser_act. The pure part, with no IPC: the tools
 * (`./browserTools`) fetch the trees, the main page's and the cross-origin iframes', and this turns them into text and
 * the map ref -> {session, backendDOMNodeId} that browser_act resolves.
 */

export interface AxValue {
  type?: string;
  value?: unknown;
}

export interface AxNode {
  nodeId: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  properties?: { name: string; value?: AxValue }[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** What a ref points at: the element in the session of the frame it lives in (none for the top page). */
export interface RefTarget {
  session?: string;
  backendNodeId: number;
  /** `button "Go"`: said back to the agent when it acts on the ref. */
  label: string;
}

/** The tree of a cross-origin iframe, and where it hangs: `owner` is its <iframe> element in `parent`'s tree. */
export interface FrameTree {
  session: string;
  parent?: string;
  owner?: number;
  url: string;
  nodes: AxNode[];
}

export interface Rendered {
  text: string;
  refs: Map<string, RefTarget>;
  /** Elements left out because the outline was long: scroll, or read the rest with browser_evaluate. */
  cut: number;
}

export interface Limits {
  lines: number;
  chars: number;
}

/** Under MAX_ANSWER_CHARS (`./compact`): Claude Code hands a longer answer over as a file. */
export const SNAPSHOT_LIMITS: Limits = { lines: 1_500, chars: 18_000 };

/** Boxes that only group: their children are shown at their own level. */
const PASS = new Set(["generic", "GenericContainer", "none", "presentation", "paragraph", "Section", "LabelText", "Abbr", "mark"]);
/** Pieces of text a StaticText already says. */
const SKIP = new Set(["InlineTextBox", "LineBreak", "ListMarker"]);
const ROLE_WORDS: Record<string, string> = { StaticText: "text", RootWebArea: "frame", WebArea: "frame", Iframe: "iframe", IframePresentational: "iframe" };
const NO_REF = new Set(["RootWebArea", "WebArea"]);

const NAME_CHARS = 120;
const VALUE_CHARS = 80;
const URL_CHARS = 100;

const str = (v?: AxValue): string => (v?.value === undefined || v.value === null ? "" : typeof v.value === "string" ? v.value : String(v.value));
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const clean = (text: string, max = NAME_CHARS) => clip(text.replace(/\s+/g, " ").trim(), max);
const isTrue = (v?: AxValue) => v?.value === true || v?.value === "true";

/** The states an agent needs to choose an element: `checked`, `disabled`, `level=2`, `url=…`. */
function extras(node: AxNode, role: string): string {
  const out: string[] = [];
  const value = clean(str(node.value), VALUE_CHARS);
  if (value) out.push(`value="${value}"`);
  for (const property of node.properties ?? []) {
    const v = property.value;
    switch (property.name) {
      case "disabled":
      case "required":
      case "readonly":
      case "selected":
      case "focused":
      case "modal":
        if (isTrue(v)) out.push(property.name);
        break;
      case "checked":
      case "pressed":
        if (isTrue(v)) out.push(property.name);
        else if (v?.value === "mixed") out.push(`${property.name}=mixed`);
        break;
      case "expanded":
        if (v?.value !== undefined) out.push(isTrue(v) ? "expanded" : "collapsed");
        break;
      case "level":
        if (v?.value !== undefined) out.push(`level=${str(v)}`);
        break;
      case "url":
        if (role === "link" && str(v)) out.push(`url=${clip(str(v), URL_CHARS)}`);
        break;
    }
  }
  return out.length > 0 ? ` ${out.join(" ")}` : "";
}

/**
 * The outline of the top page and its frames. Each shown element with a DOM node gets the next ref ("e1", "e2"…), the
 * same on every call for the same tree; the map is replaced by the next snapshot.
 */
export function renderSnapshot(top: AxNode[], frames: readonly FrameTree[], limits: Limits = SNAPSHOT_LIMITS): Rendered {
  const refs = new Map<string, RefTarget>();
  const lines: string[] = [];
  let chars = 0;
  let cut = 0;
  let count = 0;
  const placed = new Set<FrameTree>();
  const ownedBy = (session: string | undefined, backendNodeId: number | undefined) =>
    backendNodeId === undefined ? [] : frames.filter((f) => f.parent === session && f.owner === backendNodeId && !placed.has(f));

  const emit = (depth: number, text: string): boolean => {
    if (lines.length >= limits.lines || chars >= limits.chars) return false;
    const line = `${"  ".repeat(depth)}${text}`;
    lines.push(line);
    chars += line.length + 1;
    return true;
  };

  /** The frames whose <iframe> is this node, drawn under it. */
  const hang = (session: string | undefined, node: AxNode, depth: number) => {
    for (const frame of ownedBy(session, node.backendDOMNodeId)) {
      placed.add(frame);
      walkTree(frame.nodes, frame.session, depth, "");
    }
  };

  const walkTree = (nodes: AxNode[], session: string | undefined, depth: number, parentName: string) => {
    const byId = new Map(nodes.map((n) => [n.nodeId, n]));
    const root = nodes.find((n) => !n.parentId || !byId.has(n.parentId)) ?? nodes[0];
    if (root) walk(root, byId, session, depth, parentName);
  };

  const walk = (node: AxNode, byId: Map<string, AxNode>, session: string | undefined, depth: number, parentName: string) => {
    if (lines.length >= limits.lines || chars >= limits.chars) {
      cut++;
      return;
    }
    const role = str(node.role);
    const name = clean(str(node.name));
    const children = (node.childIds ?? []).map((id) => byId.get(id)).filter((n): n is AxNode => n !== undefined);
    const below = (to: number, named: string) => children.forEach((child) => walk(child, byId, session, to, named));
    // The top page's own root says nothing the head line does not; a frame's root says it is one.
    if (node.ignored || PASS.has(role) || (!session && NO_REF.has(role))) {
      below(depth, parentName);
      hang(session, node, depth);
      return;
    }
    if (SKIP.has(role)) return;
    if (role === "StaticText") {
      if (name && !parentName.includes(name)) emit(depth, `text "${name}"`);
      return;
    }
    const word = ROLE_WORDS[role] ?? (role || "element");
    const label = `${word}${name ? ` "${name}"` : ""}`;
    let ref: string | undefined;
    if (node.backendDOMNodeId !== undefined && !NO_REF.has(role)) ref = `e${++count}`;
    if (!emit(depth, `${ref ? `${ref} ` : ""}${label}${extras(node, role)}`)) {
      if (ref) count--;
      cut++;
      return;
    }
    if (ref && node.backendDOMNodeId !== undefined) refs.set(ref, { session, backendNodeId: node.backendDOMNodeId, label });
    hang(session, node, depth + 1);
    below(depth + 1, name || parentName);
  };

  walkTree(top, undefined, 0, "");
  // A frame whose <iframe> element the tree does not show (or not found): after the page, as its own block.
  for (let again = true; again; ) {
    again = false;
    for (const frame of frames) {
      if (placed.has(frame)) continue;
      placed.add(frame);
      again = true;
      walkTree(frame.nodes, frame.session, 0, "");
    }
  }
  if (cut > 0) lines.push(`… ${cut} more elements not shown (scroll and snapshot again, or read the page with browser_evaluate).`);
  return { text: lines.join("\n"), refs, cut };
}
