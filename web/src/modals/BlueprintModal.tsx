import { onSettled } from "solid-js";
import "../styles/08-settings.css";
import { downloadFile } from "../exporting";
import { parseMarkdownWithFrontmatter, type ParsedMarkdownNote } from "../vaultTransfer";
import { backdropCloser, useDialogA11y } from "./backdropCloser";
import { IconX } from "../Icons";

export interface BlueprintModalProps {
  blueprintText: string;
  workspaceSlug: string;
  onClose: () => void;
  onImportMarkdownNotes: (notes: ParsedMarkdownNote[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function BlueprintModal(props: BlueprintModalProps) {
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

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
    <div class="modal-backdrop" {...backdropCloser(props.onClose)}>
      <div
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label="workspace.dcf Live Blueprint"
        style="max-width: 720px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3>workspace.dcf (Live Blueprint)</h3>
          <div class="row" style="gap: 6px">
            <button
              type="button"
              class="btn compact"
              title="Import one or more Markdown (.md) files into the active page"
              onClick={handleImportClick}
            >
              ↑ Import .md
            </button>
            <button
              type="button"
              class="btn compact"
              onClick={() => {
                downloadFile(`${props.workspaceSlug || "workspace"}.dcf`, props.blueprintText);
              }}
            >
              ↓ Download .dcf
            </button>
            <button type="button" class="icon-btn" onClick={props.onClose}><IconX size={14} /></button>
          </div>
        </div>
        <pre class="blueprint">{props.blueprintText}</pre>
      </div>
    </div>
  );
}
