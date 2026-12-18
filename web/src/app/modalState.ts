// Shapes of App-level state (dialogs, overlays, undo history), shared by
// App.tsx and the modules it hands that state to.

import type {
  CollectionFieldSpec,
  PageBlock,
  Model,
  PropValue,
  TrackrNode,
} from "../api";
import type { Automation, AutomationDraft } from "../automations/model";
import { type PageView } from "../pageView";

/** Blocks the add-block form makes; "page" is a page tile, new or linking an existing page. */
export type AddBlockKind = "collection" | "page" | "button";
/** A new collection block's starting scope. */
export type AddBlockScope = "local" | "subtree" | "global";

/** The New page form: where the page goes (null is the top level) and how it starts. */
export interface NewPageModalState {
  parentId: number | null;
  parentLabel: string;
  /** Open with the first template picked (New page from template). */
  fromTemplate?: boolean;
}

export interface CreateModalState {
  parentId: number | null;
  parentLabel: string;
  collectionModel?: string;
  collectionFields?: CollectionFieldSpec[];
  extraFields?: string[];
  initialProps?: Record<string, PropValue>;
  defaultTemplateId?: string;
  startBlank?: boolean;
  collectionBlockId?: number;
  /** The view the new page starts with (from New ▾). */
  initialView?: PageView;
}

export interface ModelModalState {
  open: true;
  initial: Model | null;
  initialName?: string;
  autoAddField?: boolean;
  scopeNode?: TrackrNode | null;
}

export interface AutoModalState {
  open: true;
  initial: Automation | null;
  /** Optional pre-filled draft (e.g. from a recipe) when creating a new automation. */
  initialDraft?: AutomationDraft | null;
  /** Where a new automation is saved; default the active container. */
  containerId?: number;
}

export interface PeekState {
  nodeId: number;
  mode: "center" | "side";
  sourceBlockId?: number;
  /** Row ids in the order the source collection view showed them; [ ] and the counter follow it. */
  rowOrder?: number[];
}

export type MoveParentTarget = { kind: "block"; block: PageBlock };

/**
 * How a page's text changed: "typed" in an editor or a diagram (which push
 * their own undo steps), or "placed" (its rows changed outside the text: the
 * save is its own undo step, as a change with no `how` is).
 */
export type BodyChangeHow = "typed" | "placed";

/** One undoable action on the App-wide undo / redo stacks. */
export interface HistoryEntry {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** When it was pushed (ms; pushHistory sets it). */
  at?: number;
}
