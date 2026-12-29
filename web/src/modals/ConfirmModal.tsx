import { createUniqueId, onSettled } from "solid-js";
import { backdropCloser, shouldConfirmModalHandleEnter, useDialogA11y } from "./backdropCloser";
import { IconX } from "../Icons";

export interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal(props: ConfirmModalProps) {
  const titleId = createUniqueId();
  const descId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;
  let cancelBtnRef: HTMLButtonElement | undefined;
  let confirmBtnRef: HTMLButtonElement | undefined;

  useDialogA11y(() => dialogRef, {
    initialFocus: () => (props.danger ? cancelBtnRef : confirmBtnRef),
  });

  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        props.onCancel();
      } else if (e.key === "Enter") {
        if (!shouldConfirmModalHandleEnter(e.target as Element | null, document.activeElement)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        props.onConfirm();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div class="modal-backdrop" style="z-index: 200" {...backdropCloser(() => props.onCancel())}>
      <div
        ref={dialogRef}
        class="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        style="max-width: 440px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3 id={titleId}>{props.title}</h3>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close"
            onClick={() => props.onCancel()}
          ><IconX size={14} /></button>
        </div>
        <div id={descId} style="font-size: 13.5px; line-height: 1.5; color: var(--text-soft)">
          {props.message}
        </div>
        <div class="modal-footer">
          <button
            ref={cancelBtnRef}
            type="button"
            class="btn"
            onClick={() => props.onCancel()}
          >
            {props.cancelLabel ?? "Cancel"}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            class={props.danger ? "btn danger" : "btn primary"}
            onClick={() => props.onConfirm()}
          >
            {props.confirmLabel ?? "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
