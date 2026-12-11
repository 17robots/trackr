import type { Element as SolidElement } from "solid-js";
import type { Attachment, BacklinkEntry, PageTemplate, TemplateInsert, TrackrNode } from "../api";

export type ObsidianMode = "live" | "source" | "preview";

export interface ObsidianEditorProps {
  value: string;
  mode: ObsidianMode;
  onModeChange: (next: ObsidianMode) => void;
  onBlur?: () => void;
  expanded?: boolean;
  compact?: boolean;
  /** The click-to-continue pad below the text; off where the page goes on below it. */
  tailPad?: boolean;
  placeholder?: string;
  allNodes?: TrackrNode[];
  currentNode?: TrackrNode;
  backlinks?: BacklinkEntry[];
  /** Backlinks and unlinked mentions under the text; off where the page draws them after its other content. */
  linkPanels?: boolean;
  onLinkUnlinkedMention?: (sourceNode: TrackrNode, nextBody: string) => void;
  pageTemplates?: PageTemplate[];
  /** Inserts a template (its text and blocks) where `/` was typed; without it the `/` menu lists no templates. */
  onInsertTemplate?: (tpl: PageTemplate) => Promise<TemplateInsert | null>;
  blobBaseUrl?: string;
  onUploadFile?: (file: File) => Promise<Attachment | null>;
  /** Finishes an upload in a page the editor no longer shows: swap `placeholder` for `replacement` there. */
  onFinishUploadInNode?: (nodeId: number, placeholder: string, replacement: string) => void;
  /** The blocks the text's rows may name; each row shows as one widget, keyed by its first block. */
  embedBlockIds?: number[];
  renderEmbed?: (
    blockId: number,
    nav: { exitUp: () => void; exitDown: () => void },
  ) => SolidElement;
  /** A key on a selected block row (moving between its blocks); true when the row used it. */
  onRowKey?: (leadId: number, e: KeyboardEvent) => boolean;
  /** A block row was selected, from the text above ("start") or below ("end"), or on block `cellId`. */
  onRowSelect?: (leadId: number, edge: "start" | "end", cellId?: number) => void;
  /** The block in a selected row that Enter, Space and z act on. */
  rowCell?: (leadId: number) => number | null;
  /** A block dragged onto the text goes on its own full-width row before body line `line` (0-based). */
  onDropBlockAtLine?: (blockId: number, line: number) => void;
  onEmbedCollection?: (
    viewType?: "table" | "board" | "calendar",
  ) => Promise<number | null> | void;
  onEmbedSubPage?: () => Promise<number | null> | void;
  onEmbedSection?: () => Promise<number | null> | void;
  onEmbedButton?: () => Promise<number | null> | void;
  onEmbedCanvas?: () => Promise<number | null> | void;
  onOpenEmbedMenu?: () => void;
  onDropNodesIntoEditor?: (nodeIds: number[]) => Promise<number[]>;
  onExitUp?: () => void;
  onExitDown?: () => void;
  /** Escape let go of the text (after onBlur): a text cell's editor hands the keys back to its row. */
  onEscape?: () => void;
  /**
   * An undo key in the text: Ctrl/⌘+Z, or u in Vim's Normal mode with no
   * command pending. `editAt` is when the newest edit the editor's own undo
   * would take back was made (0: none). Return true when the app's undo took
   * it; the editor then leaves it alone.
   */
  onUndoKey?: (editAt: number) => boolean;
  /**
   * Alt+h / Alt+l with the cursor on body line `line` (0-based) of `text` (the
   * editor's text), `col` characters into it: its paragraph goes into the
   * nearest row as a text cell.
   */
  onMoveTextSideways?: (text: string, line: number, dir: -1 | 1, col: number) => void;
  onOpenWikilink?: (targetTitle: string, inNewTab?: boolean) => void;
  onClickTag?: (tag: string) => void;
  scrollToHeading?: string | null;
  vimMode?: boolean;
  onVimStatusChange?: (info: { mode: string; line: number; col: number }) => void;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onChange: (next: string) => void;
  onSave: (next: string) => void;
}
