import type { Element as SolidElement } from "solid-js";
import type { Attachment, BacklinkEntry, PageTemplate, TrackrNode } from "../api";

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
  blobBaseUrl?: string;
  onUploadFile?: (file: File) => Promise<Attachment | null>;
  /** Finishes an upload in a page the editor no longer shows: swap `placeholder` for `replacement` there. */
  onFinishUploadInNode?: (nodeId: number, placeholder: string, replacement: string) => void;
  embedBlockIds?: number[];
  renderEmbed?: (
    blockId: number,
    nav: { exitUp: () => void; exitDown: () => void },
  ) => SolidElement;
  onEmbedCollection?: (
    viewType?: "table" | "board" | "calendar",
  ) => Promise<number | null> | void;
  onEmbedPage?: () => Promise<number | null> | void;
  onEmbedSubPage?: () => Promise<number | null> | void;
  onEmbedColumns?: () => Promise<number | null> | void;
  onEmbedSection?: () => Promise<number | null> | void;
  onEmbedButton?: () => Promise<number | null> | void;
  onEmbedCanvas?: () => Promise<number | null> | void;
  onOpenEmbedMenu?: () => void;
  onDropNodesIntoEditor?: (nodeIds: number[]) => Promise<number[]>;
  onExitUp?: () => void;
  onExitDown?: () => void;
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
