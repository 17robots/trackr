// Shapes of App-level dialog and overlay state, shared by App.tsx and the
// modules it hands that state to.

import type {
  CollectionFieldSpec,
  CollectionItemTemplate,
  ContainerBlock,
  Model,
  PropValue,
  TrackrNode,
} from "../api";
import type { AutomationDef } from "../automations";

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
  initial: AutomationDef | null;
}

export interface PeekState {
  nodeId: number;
  mode: "center" | "side";
  sourceBlockId?: number;
}

export type MoveParentTarget =
  | { kind: "container"; node: TrackrNode }
  | { kind: "block"; block: ContainerBlock };

