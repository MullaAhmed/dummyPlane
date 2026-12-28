import type { ComponentType } from "react";
import {
  BringToFront,
  ChevronRight,
  ClipboardPaste,
  Columns2,
  Columns3,
  Columns4,
  Copy,
  CopyPlus,
  Ellipsis,
  FileDiff,
  Focus,
  FoldVertical,
  FolderClock,
  FolderOpen,
  Grid2x2,
  Group,
  History,
  Kanban,
  LayoutGrid,
  Link,
  Link2,
  ListTree,
  Lock,
  LockOpen,
  LogOut,
  MessageCirclePlus,
  MessageSquare,
  Minimize2,
  Moon,
  Network,
  NotebookText,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Scan,
  RefreshCw,
  RotateCw,
  Search,
  SearchX,
  SendToBack,
  Shrink,
  Smartphone,
  SlidersHorizontal,
  Square,
  SquarePlus,
  StickyNote,
  StretchHorizontal,
  StretchVertical,
  Tag,
  Landmark,
  Terminal,
  Brush,
  CircleStop,
  Trash2,
  UnfoldVertical,
  Ungroup,
  Undo2,
  UserCog,
  UserPlus,
  Waypoints,
  X,
} from "lucide-react";

export type Glyph = ComponentType<{ className?: string }>;

/**
 * The icon map: one meaning, one glyph. A ring's chip, a ⋯ menu's row and the palette's line name a glyph by its
 * meaning, so the one learnt on the ring is the one seen in the menu. A glyph that means two things is a declared alias
 * (`ALIASES`), checked by icons.test.ts together with the rule that every ring glyph is in this map. An agent's mark is
 * not here: it is the agent's own (src/agents/marks/AgentMark.tsx). The table in docs/design-system.md, § Icons, mirrors it.
 */
export const ICONS = {
  // The things done to a node or a selection
  copy: Copy,
  /** What is selected in a terminal, into a chat's message. */
  toChat: MessageCirclePlus,
  paste: ClipboardPaste,
  duplicate: CopyPlus,
  rename: Pencil,
  note: StickyNote,
  /** Remote Control, the phone that follows a session; a group's speciality and its pantheon of names. */
  remote: Smartphone,
  speciality: Tag,
  pantheon: Landmark,
  /** The notes of a group: its own, not the quick note beside a node. */
  groupNotes: NotebookText,
  review: FileDiff,
  zoom: Focus,
  write: MessageSquare,
  /** Closes it, in danger ink: a terminal, a group, a Fleet. */
  close: X,
  /** Deletes a drawing or a thing without a window of its own; a node is closed, never deleted. */
  delete: Trash2,
  stop: Square,
  pause: Pause,
  resume: Play,
  restart: RotateCw,
  /** A chat's conversation summed up, to free its agent's context. */
  compact: Shrink,
  /** Finds words in a chat. */
  find: Search,
  /** A chat card drawn anew. */
  redraw: RefreshCw,
  minimize: Minimize2,
  copyLink: Link2,
  /** A node's dummyplane:// address, which another agent reads: beside `copyLink`, never its twin. */
  copyAddress: Waypoints,
  /** A Claude session taken up again, started anew, or the latest of the folder. */
  resumeSession: History,
  newSession: SquarePlus,
  continueLatest: FolderClock,
  /** Back to the default model. */
  modelDefault: Undo2,
  // Order and groups
  arrange: LayoutGrid,
  front: BringToFront,
  back: SendToBack,
  lock: Lock,
  unlock: LockOpen,
  group: Group,
  ungroup: Ungroup,
  fold: FoldVertical,
  unfold: UnfoldVertical,
  leaveGroup: LogOut,
  // What is placed on the canvas
  console: Terminal,
  inFolder: FolderOpen,
  /** The canvas seen whole. */
  overview: Scan,
  addAgent: UserPlus,
  otherAgent: Plus,
  fleet: Network,
  /** Links a Fleet to a group: the Fleet's own glyph, a declared alias. */
  linkFleet: Network,
  link: Link,
  kanban: Kanban,
  /** A Fleet's mission: its overnight run, the Manager that runs it, stopping it, the loops, cleaning up what past ones left. */
  overnight: Moon,
  manager: UserCog,
  stopMission: CircleStop,
  loops: Repeat,
  cleanUp: Brush,
  // The ring's own
  more: Ellipsis,
  options: SlidersHorizontal,
  /** A chip that opens a level of its own, on its glyph's row: a click is the only way to find out. More's own "⋯" is its mark. */
  opensLevel: ChevronRight,
  noAgent: SearchX,
  // The layouts of Arrange: the shape each lays the canvas out in
  layoutGrid: Grid2x2,
  layoutRow: StretchVertical,
  layoutColumn: StretchHorizontal,
  layoutColumns2: Columns2,
  layoutColumns3: Columns3,
  layoutColumns4: Columns4,
  layoutTree: ListTree,
} as const satisfies Record<string, Glyph>;

export type IconName = keyof typeof ICONS;

/** Two meanings that share one glyph on purpose: the second is a use of the first. */
export const ALIASES: readonly (readonly [IconName, IconName])[] = [["fleet", "linkFleet"]];
