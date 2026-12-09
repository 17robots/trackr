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

export type AddBlockKind = "collection" | "doc" | "container" | "button" | "hoist";

export interface ContainerModalState {
  parentId: number | null;
  parentLabel: string;
  initialKind?: "page" | "database";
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
}

export type MoveParentTarget =
  | { kind: "container"; node: TrackrNode }
  | { kind: "block"; block: ContainerBlock };

/** One undoable action on the App-wide undo / redo stacks. */
export interface HistoryEntry {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}
