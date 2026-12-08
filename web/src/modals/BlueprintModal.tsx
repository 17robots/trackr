import { isTemplateNode, type TrackrNode } from "../api";
import {
  nodeToMarkdownWithFrontmatter,
  parseMarkdownWithFrontmatter,
  triggerTextDownload,
  type ParsedMarkdownNote,
} from "../vaultTransfer";

export interface BlueprintModalProps {
  blueprintText: string;
  workspaceSlug: string;
  nodes: TrackrNode[];
  onClose: () => void;
  onImportMarkdownNotes: (notes: ParsedMarkdownNote[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function BlueprintModal(props: BlueprintModalProps) {
  function handleImportClick() {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".md,.markdown,text/markdown";
    inp.multiple = true;
    inp.onchange = async () => {
      const files = Array.from(inp.files ?? []);
      if (files.length === 0) return;
      const notes: ParsedMarkdownNote[] = [];
      for (const f of files.slice(0, 100)) {
        const raw = await f.text();
        notes.push(...parseMarkdownWithFrontmatter(raw, f.name).slice(0, 200));
      }
      if (notes.length > 0) {
        await props.onImportMarkdownNotes(notes);
      }
    };
    inp.click();
  }

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div class="modal" style="max-width: 720px" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <h3>workspace.dcf (Live Blueprint)</h3>
          <div class="row" style="gap: 6px">
            <button
              type="button"
              class="btn compact"
              title="Import one or more Markdown (.md) files into the active container"
              onClick={handleImportClick}
            >
              ↑ Import .md
            </button>
            <button
              type="button"
              class="btn compact"
              title="Download all notes & items as portable Markdown with YAML frontmatter"
              onClick={() => {
                const exportable = props.nodes.filter((n) => !isTemplateNode(n));
                const bundle = exportable
                  .map(
                    (n) => `<!-- trackr-node-id: ${n.id} -->\n${nodeToMarkdownWithFrontmatter(n)}`,
                  )
                  .join("\n\n");
                triggerTextDownload(
                  `${props.workspaceSlug || "trackr-vault"}-export.md`,
                  bundle,
                  "text/markdown;charset=utf-8",
                );
                props.onNotify(`Exported ${exportable.length} items as Markdown`);
              }}
            >
              ↓ Export Markdown
            </button>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                triggerTextDownload(`${props.workspaceSlug || "workspace"}.dcf`, props.blueprintText);
              }}
            >
              ↓ Download .dcf
            </button>
            <button type="button" class="icon-btn" onClick={props.onClose}>
              ×
            </button>
          </div>
        </div>
        <pre class="blueprint">{props.blueprintText}</pre>
      </div>
    </div>
  );
}
