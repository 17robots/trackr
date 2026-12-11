// Shapes of App-level state (dialogs, overlays, undo history), shared by
// App.tsx and the modules it hands that state to.

import type {
  CollectionFieldSpec,
  PageBlock,
  Model,
  PropValue,
  TrackrNode,
} from "../api";
import type { Automation } from "../automations/model";
import { type PageView } from "../pageView";

/** Blocks the add-block form makes; "page" is a page tile, new or linking an existing page. */
export type AddBlockKind = "collection" | "page" | "button" | "hoist";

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

/** How a page's text changed: typed in its editor, or its rows changed outside the text. */
export type BodyChangeHow = "typed" | "placed";

/** One undoable action on the App-wide undo / redo stacks. */
export interface HistoryEntry {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** When it was pushed (ms; pushHistory sets it). */
  at?: number;
  /**
   * The pages whose text it changes outside their editors (a delete taking a
   * block's place, a move taking a tile): the undo key in one of those
   * pages' editors takes it back when it is newer than the editor's own edits.
   */
  pages?: number[];
  /** A save of text typed in this page's editor: that editor's own undo covers it. */
  typed?: number;
}
