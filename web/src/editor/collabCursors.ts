/**
 * CodeMirror 6 extension for live remote collaborator cursors and selections,
 * driven by `COLLAB_CURSORS_EVENT` dispatched from the page's WebSocket session.
 */

import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

export interface RemoteCollabCursor {
  clientId: string;
  name: string;
  pos: number;
  anchor?: number;
  updatedAt: number;
}

export interface CollabCursorsEventDetail {
  nodeId: number;
  cursors: RemoteCollabCursor[];
}

export interface CollabLocalPatchDetail {
  nodeId: number;
  body_md: string;
  base_md: string;
}

export const COLLAB_CURSORS_EVENT = "trackr:collab-cursors";
export const COLLAB_LOCAL_PATCH_EVENT = "trackr:collab-local-patch";

const COLLAB_PALETTE = [
  "#e06c75",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
];

export function collabColorForClient(clientId: string): string {
  let h = 2166136261;
  for (let i = 0; i < clientId.length; i++) {
    h ^= clientId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return COLLAB_PALETTE[Math.abs(h) % COLLAB_PALETTE.length];
}

class CollabCaretWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly color: string,
  ) {
    super();
  }

  eq(other: CollabCaretWidget) {
    return other.name === this.name && other.color === this.color;
  }

  toDOM() {
    const wrap = document.createElement("span");
    wrap.className = "cm-collab-caret";
    wrap.style.borderLeftColor = this.color;
    wrap.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.className = "cm-collab-label";
    label.style.backgroundColor = this.color;
    label.textContent = this.name;
    wrap.appendChild(label);
    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

export const setRemoteCursorsEffect = StateEffect.define<RemoteCollabCursor[]>();

export const remoteCursorsField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setRemoteCursorsEffect)) {
        const docLen = tr.state.doc.length;
        const ranges: Array<{ from: number; to: number; deco: Decoration }> = [];
        for (const c of eff.value) {
          const pos = Math.max(0, Math.min(docLen, c.pos));
          const anchor = c.anchor !== undefined ? Math.max(0, Math.min(docLen, c.anchor)) : pos;
          const color = collabColorForClient(c.clientId);
          if (anchor !== pos) {
            const from = Math.min(anchor, pos);
            const to = Math.max(anchor, pos);
            ranges.push({
              from,
              to,
              deco: Decoration.mark({
                class: "cm-collab-selection",
                attributes: { style: `background-color: ${color}29;` },
              }),
            });
          }
          ranges.push({
            from: pos,
            to: pos,
            deco: Decoration.widget({
              widget: new CollabCaretWidget(c.name || "Collaborator", color),
              side: 1,
            }),
          });
        }
        ranges.sort((a, b) => a.from - b.from || a.to - b.to);
        next = Decoration.set(
          ranges.map((r) => r.deco.range(r.from, r.to)),
          true,
        );
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
