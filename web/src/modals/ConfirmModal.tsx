import { onSettled } from "solid-js";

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
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        props.onCancel();
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        props.onConfirm();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div class="modal-backdrop" onClick={() => props.onCancel()}>
      <div
        class="modal"
        style="max-width: 440px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3>{props.title}</h3>
          <button
            type="button"
            class="icon-btn"
            aria-label="Close"
            onClick={() => props.onCancel()}
          >
            ×
          </button>
        </div>
        <div style="font-size: 13.5px; line-height: 1.5; color: var(--text-soft)">
          {props.message}
        </div>
        <div class="modal-footer">
          <button
            type="button"
            class="btn"
            onClick={() => props.onCancel()}
          >
            {props.cancelLabel ?? "Cancel"}
          </button>
          <button
            type="button"
            class={props.danger ? "btn danger" : "btn primary"}
            autofocus
            onClick={() => props.onConfirm()}
          >
            {props.confirmLabel ?? "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
