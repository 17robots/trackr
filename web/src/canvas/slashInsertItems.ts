import type { GridCanvasProps } from "../GridCanvas";
import type { SlashInsertItem } from "./SlashInsertPopover";

type SlashInsertProps = Pick<
  GridCanvasProps,
  "onAddBlockKind" | "onQuickNewDoc" | "onQuickNewCanvas" | "onQuickInsertBlock"
>;

// The block kinds the `/` insert menu offers on the Layout canvas. With a
// target section, new blocks go into it (expanding it first) and "Section" is
// left out. Extracted from GridCanvas; `props` is read lazily so it stays
// reactive.
export function slashInsertItems(
  props: SlashInsertProps,
  secId: number | undefined,
  ensureSectionExpanded: (secId: number | undefined) => void,
): SlashInsertItem[] {
  const base: SlashInsertItem[] = [
    {
      id: "collection",
      icon: "⊞",
      label: "Collection",
      desc: "Inline or own section — blank, template, or shared model",
      run: () => {
        ensureSectionExpanded(secId);
        props.onAddBlockKind("collection", secId);
      },
    },
    {
      id: "document",
      icon: "¶",
      label: "Document",
      desc: "Create & open a new document",
      run: () => {
        ensureSectionExpanded(secId);
        if (props.onQuickNewDoc) props.onQuickNewDoc(secId);
        else props.onAddBlockKind("doc", secId);
      },
    },
    {
      id: "container",
      icon: "▣",
      label: "Page Tile",
      desc: "Tile showing a nested page inside this one",
      run: () => {
        ensureSectionExpanded(secId);
        props.onAddBlockKind("container", secId);
      },
    },
    {
      id: "button",
      icon: "▷",
      label: "Button",
      desc: "1-click action, report, or automation button",
      run: () => {
        ensureSectionExpanded(secId);
        props.onAddBlockKind("button", secId);
      },
    },
    ...(props.onQuickNewCanvas
      ? [
          {
            id: "canvas",
            icon: "◇",
            label: "Canvas Diagram",
            desc: "Spatial whiteboard with cards & connectors",
            run: () => {
              ensureSectionExpanded(secId);
              props.onQuickNewCanvas?.(secId);
            },
          },
        ]
      : []),
  ];
  if (!secId) {
    base.splice(1, 0, {
      id: "section",
      icon: "▾",
      label: "Section",
      desc: "Collapsible section to group blocks",
      run: () => props.onQuickInsertBlock?.("section"),
    });
  }
  return base;
}
