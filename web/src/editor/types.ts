import type { Element as SolidElement } from "solid-js";
import type { Attachment, BacklinkEntry, BaseViewStyle, BlockPlace, IncomingRelationGroup, PageTemplate, TrackrNode } from "../api";

export type EditorMode = "live" | "source" | "preview";

export interface MarkdownEditorProps {
  value: string;
  mode: EditorMode;
  onModeChange: (next: EditorMode) => void;
  onBlur?: () => void;
  expanded?: boolean;
  compact?: boolean;
  /** True when the hosting page is locked (read-only page lock). */
  locked?: boolean;
  /** A ▾ in the left margin beside each heading folds it (editor/headingFold.ts). */
  foldHeadings?: boolean;
  /** The click-to-continue pad below the text; off where the page goes on below it. */
  tailPad?: boolean;
  /** Hide the inline DocOutline bar when the host page header already provides an Outline toggle. */
  hideOutline?: boolean;
  placeholder?: string;
  allNodes?: TrackrNode[];
  currentNode?: TrackrNode;
  backlinks?: BacklinkEntry[];
  incomingRelations?: IncomingRelationGroup[];
  onLinkRelationItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onUnlinkRelationItem?: (group: IncomingRelationGroup, item: TrackrNode) => void;
  onCreateRelationItem?: (group: IncomingRelationGroup, title: string) => Promise<void> | void;
  onSaveComments?: (node: TrackrNode, nextJson: string) => void;
  askConfirm?: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  onToast?: (msg: string, canUndo?: boolean, durationMs?: number) => void;
  onSetWordGoal?: (node: TrackrNode, goal: number | "") => void;
  /** Backlinks and unlinked mentions under the text; off where the page draws them after its other content. */
  linkPanels?: boolean;
  onLinkUnlinkedMention?: (sourceNode: TrackrNode, nextBody: string) => void;
  pageTemplates?: PageTemplate[];
  /** Inserts a template (its text and blocks) where `/` was typed; without it the `/` menu lists no templates. */
  /** Puts a template in at `place` (a template page by the server, a built-in's blocks after its text). */
  onInsertTemplate?: (tpl: PageTemplate, place: BlockPlace) => Promise<boolean>;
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
  /**
   * A block dragged onto the text: with `side` ("left" | "right"), pairs the block
   * beside the prose chunk at 0-based `line`; without `side`, puts the block on its
   * own full-width row before 0-based `line`.
   */
  onDropBlockAtLine?: (
    blockId: number,
    line: number,
    side?: "left" | "right",
    targetEndLine?: number,
  ) => void;
  /**
   * A plain-text block (heading/paragraph/list/callout/etc., or folded section /
   * selection `srcLine..srcEndLine`) dragged by its hover gutter grip onto another
   * text line (0-based): "left"/"right" pairs both into 2 columns; "above"/"below"
   * moves the block before `targetLine`.
   */
  onDropProseAtLine?: (
    srcLine: number,
    targetLine: number,
    zone: "above" | "below" | "left" | "right",
    srcEndLine?: number,
    targetEndLine?: number,
  ) => void;
  // Adding a block from the `/` menu: the server places it at `place`
  // (core add_block) and the text comes back with its marker.
  onEmbedCollection?: (
    viewType: BaseViewStyle | undefined,
    place: BlockPlace,
  ) => Promise<number | null> | void;
  onEmbedSubPage?: (place: BlockPlace) => Promise<number | null> | void;
  onEmbedButton?: (place: BlockPlace) => Promise<number | null> | void;
  onEmbedCanvas?: (place: BlockPlace) => Promise<number | null> | void;
  /** Inserts a pure-text multi-column / multi-row layout at 0-based line `atLine`. */
  onInsertTextLayout?: (cols: number, rowsPerCol: number, atLine?: number, baseBody?: string) => void;
  onOpenEmbedMenu?: () => void;
  /** Pages dropped on the text: each moves under the page with a tile, the first at `place`. */
  onDropNodesIntoEditor?: (nodeIds: number[], place: BlockPlace) => Promise<number[]>;
  onExitUp?: () => void;
  onExitDown?: () => void;
  /** Escape let go of the text (after onBlur): a text cell's editor hands the keys back to its row. */
  onEscape?: () => void;
  /**
   * The page whose text this editor edits, for its undo steps (undoHost.ts):
   * the step's label, and the page's text for the editor's text, so a step
   * can still be taken back once the editor is gone.
   */
  undoTarget?: { pageId: number; label: string; bodyFor: (doc: string) => string };
  /**
   * Alt+← / Alt+→ (Alt+h / Alt+l) with the cursor on body line `line` (0-based)
   * of `text` (the editor's text), `col` characters into it: its paragraph goes
   * into the nearest row as a text cell (or a text cell moves across columns).
   * Return false when nothing moved (e.g. a prose page with no rows) so normal
   * cursor navigation can run.
   */
  onMoveTextSideways?: (
    text: string,
    line: number,
    dir: -1 | 1,
    col: number,
    endLine?: number,
  ) => boolean | void;
  /**
   * Alt+↑ / Alt+↓ (Alt+k / Alt+j) when lines inside a text cell cannot move
   * further: moves the text cell itself vertically in its row/column.
   */
  onMoveTextVertically?: (text: string, line: number, dir: -1 | 1, col: number) => boolean | void;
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
