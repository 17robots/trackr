// Shapes of App-level state (dialogs, overlays, undo history), shared by
// App.tsx and the modules it hands that state to.

import type {
  CollectionFieldSpec,
  CollectionItemTemplate,
  ContainerBlock,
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
  initialView?: PageView;
  /** The title typed so far (the palette's New layout page "…"). */
  initialTitle?: string;
  /** Open with the first template picked (New page from template). */
  fromTemplate?: boolean;
}

export interface CreateModalState {
  parentId: number | null;
  parentLabel: string;
  defaultKind: "doc" | "item";
  collectionModel?: string;
  collectionFields?: CollectionFieldSpec[];
  extraFields?: string[];
  initialProps?: Record<string, PropValue>;
  itemTemplates?: CollectionItemTemplate[];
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

export type MoveParentTarget = { kind: "block"; block: ContainerBlock };

/** One undoable action on the App-wide undo / redo stacks. */
export interface HistoryEntry {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}
