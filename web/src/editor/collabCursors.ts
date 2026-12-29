/**
 * CodeMirror 6 extension for live remote collaborator cursors and selections,
 * driven by `COLLAB_CURSORS_EVENT` dispatched from the page's WebSocket session.
 */

import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import {
  collabColorForClient,
  type RemoteCollabCursor,
} from "./collabEvents";

export {
  COLLAB_CRDT_LOCAL_OPS_EVENT,
  COLLAB_CRDT_REMOTE_EVENT,
  COLLAB_CRDT_STATE_REPLY_EVENT,
  COLLAB_CURSORS_EVENT,
  COLLAB_LOCAL_PATCH_EVENT,
  collabColorForClient,
  getLocalCollabClientId,
  isCollabActiveForNode,
  setCollabActiveForNode,
  setLocalCollabClientId,
  type CollabCrdtLocalOpsDetail,
  type CollabCrdtRemoteDetail,
  type CollabCrdtStateReplyDetail,
  type CollabCursorsEventDetail,
  type CollabLocalPatchDetail,
  type RemoteCollabCursor,
} from "./collabEvents";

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
